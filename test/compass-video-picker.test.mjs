import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as afterWatch from '../src/commands/compass/video-after-watch.mjs';
import * as videoAuthors from '../src/commands/compass/video-authors.mjs';
import * as videoCore from '../src/commands/compass/video-core.mjs';
import * as videoDistribution from '../src/commands/compass/video-distribution.mjs';
import * as videoFlowSource from '../src/commands/compass/video-flow-source.mjs';
import * as videoHotspot from '../src/commands/compass/video-hotspot.mjs';
import * as videoList from '../src/commands/compass/video-list.mjs';
import * as videoProducts from '../src/commands/compass/video-products.mjs';
import * as videoSupply from '../src/commands/compass/video-supply.mjs';
import * as videoTop from '../src/commands/compass/video-top.mjs';
import * as videoTrend from '../src/commands/compass/video-trend.mjs';
import * as rankVideo from '../src/commands/compass/rank-video.mjs';
import { fakeTransport, run } from './compass-analysis-harness.mjs';
import { LATEST_EARLY, RANGE, assertConfigRequest, configFailures, datesOfQuery, pathsOf, pickerConfig } from './compass-picker-fixtures.mjs';

// The 罗盘 短视频 commands (CP-05) and the 短视频榜 read their page's date picker first (src/commands/compass/picker-window.mjs): the window they send is the one the picker would take from
// the platform's date configuration, not "the 7 days ending yesterday" by the clock. This file holds the tests that are the same for all of them and need no answer of the platform's own shape:
// the picker (literals here, not the modules' constants), the order of the requests, the request the page sends once the last day with data is yesterday (byte for byte what these commands sent before
// they read the configuration — the strings below were printed by the UNCONVERTED commands with the tests' clock, 2026-09-29 10:00 Beijing, nothing sent), the one note and the dates of the request
// when it is not. The data answers here are junk on purpose: only the first data request of each run matters, and the run ends with SCHEMA_MISMATCH after it.
//
// The pages and the pickers (the raw captures of 2026-09-28 and the page code are cited in each command's header):
//   video_rebuild at /shop/video/overview  (概览)   video-authors, video-list, video-top, and the overview scope of video-core / -distribution / -products / -supply / -trend
//   video_rebuild at /shop/video/self      (账号分析) video-flow-source, and the account scope of video-core / -distribution / -products / -supply / -trend
//   doudian_search_after_watch_author_video, no path (the 看后搜 block of the 账号分析 page)   video-after-watch
//   video_rank at /shop/chance/video-rank  (短视频榜)  rank-video

const OVERVIEW = { biz: 'video_rebuild', path: '/shop/video/overview' };
const SELF = { biz: 'video_rebuild', path: '/shop/video/self' };
const AFTER_WATCH = { biz: 'doudian_search_after_watch_author_video', path: null };
const VIDEO_RANK = { biz: 'video_rank', path: '/shop/chance/video-rank' };

/** What the unconverted commands sent (cpw-old-request.mjs, the tests' clock): the URL and the headers of the first data request. */
const OLD = {
    'video-after-watch': {
        url: 'https://compass.jinritemai.com/compass_api/shop/mall/dd_search/after_watch/author_video_list?audit_status=6&content_type=-1&video_date_info=%7B%22date_type%22%3A999%2C%22begin_date%22%3A%222026-07-31+00%3A00%3A00%22%2C%22end_date%22%3A%222026-09-28+00%3A00%3A00%22%2C%22activity_id%22%3A%22%22%7D&page_no=1&page_size=5&date_type=21&end_date=2026%2F09%2F28+00%3A00%3A00&begin_date=2026%2F09%2F22+00%3A00%3A00&activity_id=&is_activity=false&source=0&video_publish_date=2026-07-31+00%3A00%3A00&sort_field=&is_asc=false&scene_type=1',
        headers: [['Agw-Js-Conv', 'str']],
    },
    'video-after-watch-counts': {
        url: 'https://compass.jinritemai.com/compass_api/shop/mall/dd_search/after_watch/video_cnt_v2?date_type=20&begin_date=2026%2F09%2F28+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&activity_id=',
        headers: [['Agw-Js-Conv', 'str']],
    },
    'video-authors': {
        url: 'https://compass.jinritemai.com/compass_api/shop/video/overview/author_rank?begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&account_type=1&page_no=1&page_size=5&sort_field=pay_amt&is_asc=false',
        headers: [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']],
    },
    'video-core': {
        url: 'https://compass.jinritemai.com/compass_api/shop/video/account_analysis/core_index?begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&range_type=0&index_selected=pay_amt%2Cpay_cnt%2Cproduct_show_cnt%2Crefund_success_amt%2Cad_costed%2Csettle_amt%2Ctrans_amt%2Ctrans_refund_amt%2Cad_costed_efficiency%2Cad_costed_roi%2Cad_receive_amt%2Cad_receive_pay_refund_amt%2Clive_pay_amt%2Csearch_pay_amt%2Clead_shop_pay_amt%2Clead_to_other_pay_amt%2Clive_ad_costed%2Clive_ad_costed_efficiency&account_type=0',
        headers: [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']],
    },
    'video-core --scope account': {
        url: 'https://compass.jinritemai.com/compass_api/shop/video/account_analysis/core_index?begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&range_type=0&index_selected=&account_type=1',
        headers: [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']],
    },
    'video-distribution': {
        url: 'https://compass.jinritemai.com/compass_api/shop/video/overview/account_distribution?begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&index_selected=pay_amt&range_type=0&with_channel=true&account_type=0',
        headers: [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']],
    },
    'video-distribution --scope account': {
        url: 'https://compass.jinritemai.com/compass_api/shop/video/account_analysis/cart_distribution?begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&index_selected=pay_amt&range_type=0&with_channel=true&account_type=1',
        headers: [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']],
    },
    'video-flow-source': {
        url: 'https://compass.jinritemai.com/compass_api/shop/video/account_analysis/flow_source?begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&account_type=1&range_type=0&author_id=&page_no=1&page_size=20&index_selected=watch_cnt%2Cproduct_show_cnt%2Cproduct_click_cnt%2Cpay_amt%2Cpay_cnt%2Cgpm%2Clive_pay_amt%2Clive_watch_cnt%2Clive_pay_cnt&sort_field=product_show_cnt&with_channel=true&is_asc=false&cart_type=1',
        headers: [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']],
    },
    'video-list': {
        url: 'https://compass.jinritemai.com/compass_api/shop/video/overview/video_list?page_no=1&page_size=10&begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&account_type=1&author_id=&range_type=0&cart_type=1&ad_type=0&index_selected=watch_cnt%2Cpay_amt%2Crefund_amt%2Clive_pay_amt%2Csearch_pay_amt%2Clead_shop_pay_amt&sort_field=',
        headers: [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']],
    },
    'video-products': {
        url: 'https://compass.jinritemai.com/compass_api/shop/video/overview/product_rank?begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&account_type=0&index_selected=product_show_cnt%2Cproduct_click_cnt%2Cpay_amt%2Crefund_amt%2Cpay_cnt%2Cpay_ucnt%2Crefund_order_cnt%2Cshow_click_cnt_rate%2Cclick_pay_cnt_rate%2Cshow_pay_cnt_rate%2Cgpm&page_no=1&page_size=5&sort_field=pay_amt&is_asc=false',
        headers: [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']],
    },
    'video-products --scope account': {
        url: 'https://compass.jinritemai.com/compass_api/shop/video/account_analysis/product_list?begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&account_type=1&index_selected=product_show_cnt%2Cproduct_click_cnt%2Cpay_amt%2Crefund_amt%2Cpay_cnt%2Cpay_ucnt%2Crefund_order_cnt%2Cshow_click_cnt_rate%2Cclick_pay_cnt_rate%2Cshow_pay_cnt_rate%2Cgpm&author_id=&page_no=1&page_size=5&sort_field=pay_amt&is_asc=false',
        headers: [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']],
    },
    'video-supply': {
        url: 'https://compass.jinritemai.com/compass_api/shop/video/overview/supply_data?begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&account_type=0',
        headers: [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']],
    },
    'video-supply --scope account': {
        url: 'https://compass.jinritemai.com/compass_api/shop/video/account_analysis/supply_data?begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&account_type=1',
        headers: [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']],
    },
    'video-trend': {
        url: 'https://compass.jinritemai.com/compass_api/shop/video/overview/core_index_trend?begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&index_selected=pay_amt&range_type=0',
        headers: [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']],
    },
    'video-trend --scope account': {
        url: 'https://compass.jinritemai.com/compass_api/shop/video/account_analysis/core_index_trend?begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&index_selected=pay_amt&range_type=0&account_type=1',
        headers: [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']],
    },
    'video-top': {
        url: 'https://compass.jinritemai.com/compass_api/shop/video/overview/top_videos?page_no=1&page_size=3&is_asc=false&begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&industry_id=1&category_id=2%2C3&ranking_type=1',
        headers: [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']],
    },
    'rank-video': {
        url: 'https://compass.jinritemai.com/compass_api/shop/video/video_rank/bring_good_flow_hot_v2?page_no=1&page_size=20&begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&ranking_type=1&search_type=1&account_type=1&industry_id=1&category_id=2%2C3',
        headers: [],
    },
    'video-hotspot': {
        url: 'https://compass.jinritemai.com/compass_api/shop/mall/search_analysis/douyin_hotspot/rank_content_luopan?page_no=1&page_size=3&is_asc=false&industry_id=1&cate_ids=2&sort_field=hot_value&hot_level=1&rank_type=1',
        headers: [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']],
    },
};

const GIVEN = ['--industry-id', '1', '--category-id', '2,3'];

// name, argv, module, the picker the page asks, the label of the command's data request (the note and the configuration's errors lead with it), the key into OLD, the exported picker
const CASES = [
    { name: 'video-after-watch', argv: [], mod: afterWatch, picker: AFTER_WATCH, label: '罗盘短视频看后搜列表', old: 'video-after-watch', exported: () => afterWatch.PICKER },
    { name: 'video-authors', argv: [], mod: videoAuthors, picker: OVERVIEW, label: '罗盘短视频作者榜', old: 'video-authors', exported: () => videoAuthors.PICKER },
    { name: 'video-core', argv: [], mod: videoCore, picker: OVERVIEW, label: '罗盘短视频核心指标', old: 'video-core', exported: () => videoCore.PICKERS.overview },
    { name: 'video-core --scope account', argv: ['--scope', 'account'], mod: videoCore, picker: SELF, label: '罗盘短视频核心指标', old: 'video-core --scope account', exported: () => videoCore.PICKERS.account, command: 'video-core' },
    { name: 'video-distribution', argv: [], mod: videoDistribution, picker: OVERVIEW, label: '罗盘短视频成交分布', old: 'video-distribution', exported: () => videoDistribution.PICKERS.overview },
    { name: 'video-distribution --scope account', argv: ['--scope', 'account'], mod: videoDistribution, picker: SELF, label: '罗盘短视频成交分布', old: 'video-distribution --scope account', exported: () => videoDistribution.PICKERS.account, command: 'video-distribution' },
    { name: 'video-flow-source', argv: [], mod: videoFlowSource, picker: SELF, label: '罗盘短视频流量来源', old: 'video-flow-source', exported: () => videoFlowSource.PICKER },
    { name: 'video-list', argv: [], mod: videoList, picker: OVERVIEW, label: '罗盘短视频列表', old: 'video-list', exported: () => videoList.PICKER },
    { name: 'video-products', argv: [], mod: videoProducts, picker: OVERVIEW, label: '罗盘短视频商品榜', old: 'video-products', exported: () => videoProducts.PICKERS.overview },
    { name: 'video-products --scope account', argv: ['--scope', 'account'], mod: videoProducts, picker: SELF, label: '罗盘短视频商品榜', old: 'video-products --scope account', exported: () => videoProducts.PICKERS.account, command: 'video-products' },
    { name: 'video-supply', argv: [], mod: videoSupply, picker: OVERVIEW, label: '罗盘短视频供给数据', old: 'video-supply', exported: () => videoSupply.PICKERS.overview },
    { name: 'video-supply --scope account', argv: ['--scope', 'account'], mod: videoSupply, picker: SELF, label: '罗盘短视频供给数据', old: 'video-supply --scope account', exported: () => videoSupply.PICKERS.account, command: 'video-supply' },
    { name: 'video-trend', argv: [], mod: videoTrend, picker: OVERVIEW, label: '罗盘短视频概览趋势', old: 'video-trend', exported: () => videoTrend.PICKERS.overview },
    { name: 'video-trend --scope account', argv: ['--scope', 'account'], mod: videoTrend, picker: SELF, label: '罗盘短视频概览趋势', old: 'video-trend --scope account', exported: () => videoTrend.PICKERS.account, command: 'video-trend' },
    { name: 'video-top', argv: GIVEN, mod: videoTop, picker: OVERVIEW, label: '罗盘短视频概览榜', old: 'video-top', exported: () => videoTop.PICKER },
    { name: 'rank-video', argv: GIVEN, mod: rankVideo, picker: VIDEO_RANK, label: '短视频榜', old: 'rank-video', exported: () => rankVideo.PICKER },
];

const JUNK = () => ({ st: 0, msg: '', data: {} });
const go = (c, fake, extra = []) => run(['compass', c.command ?? c.name, ...c.argv, ...extra], fake, { compass: { [c.command ?? c.name]: c.mod } });
const NOTE = (label, latest, begin) => `[WINDOW_NOT_YESTERDAY] ${label}: the platform has data up to ${latest}; the 近7天 window is ${begin} … ${latest} — yesterday's data (2026-09-28) is not ready yet`;

for (const c of CASES) {
    test(`${c.name}: the first request is the page's date configuration (data_type ${c.picker.biz}${c.picker.path === null ? ', no path' : `, path ${c.picker.path}`}), read alone and once; the page's own request follows`, async () => {
        assert.deepEqual(c.exported(), c.picker, 'the picker the command exports is the one the page asks with');
        assert.ok(Object.isFrozen(c.exported()), 'and nothing can change it');
        const fake = fakeTransport(JUNK, { picker: true });
        const r = await go(c, fake);
        assert.equal(r.code, 1, 'the junk data answer ends the run after the first data request');
        assert.match(r.err, /SCHEMA_MISMATCH/);
        assert.equal(fake.configs.length, 1, 'one read of the configuration');
        assertConfigRequest(fake.order[0], c.picker);
        assert.equal(pathsOf(fake.order).length, 2, 'the configuration, the page\'s request, nothing else');
        assert.equal(pathsOf(fake.order)[0], RANGE);
        assert.notEqual(pathsOf(fake.order)[1], RANGE);
    });

    test(`${c.name}: with yesterday as the last day with data the request is byte for byte the one sent before the configuration was read — the same URL, the same headers — and the run says nothing about the window`, async () => {
        const fake = fakeTransport(JUNK, { picker: true });
        const r = await go(c, fake);
        assert.equal(r.code, 1);
        assert.equal(fake.sent[0].method, 'GET');
        assert.equal(fake.sent[0].url, OLD[c.old].url);
        assert.deepEqual(fake.sent[0].headers, OLD[c.old].headers);
        assert.equal(fake.sent[0].body, null);
        assert.doesNotMatch(r.err, /WINDOW_NOT_YESTERDAY/);
        // the picker's own rule when the configuration has no entry for 近7天: the 7 days ending the last day with data — the same window
        const bare = fakeTransport(JUNK, { picker: { config: pickerConfig({ without: [21] }) } });
        await go(c, bare);
        assert.equal(bare.sent[0].url, OLD[c.old].url);
    });

    test(`${c.name}: a last day with data two days before today ends the window there — the request carries 2026-09-21 … 2026-09-27, not yesterday — and ONE note says so, first on stderr`, async () => {
        const fake = fakeTransport(JUNK, { picker: { config: pickerConfig({ latest: LATEST_EARLY }) } });
        const r = await go(c, fake);
        assert.equal(r.code, 1);
        assert.deepEqual(datesOfQuery(fake.sent[0]), { begin: '2026-09-21', end: '2026-09-27' });
        assert.doesNotMatch(fake.sent[0].url, /2026%2F09%2F28/, 'yesterday (2026-09-28) is not asked for');
        const lines = r.err.split('\n').filter(Boolean);
        assert.equal(lines[0], NOTE(c.label, '2026-09-27', '2026-09-21'));
        assert.equal(lines.filter((l) => l.startsWith('[WINDOW_NOT_YESTERDAY]')).length, 1, 'one note per run');
    });
}

test('video-after-watch: the 发布时间 window is the clock\'s, not the picker\'s — the page builds it from dayjs() (60 days ending yesterday by the clock), so a figures window that ends the day before yesterday leaves it alone', async () => {
    const fake = fakeTransport(JUNK, { picker: { config: pickerConfig({ latest: LATEST_EARLY }) } });
    const r = await go(CASES[0], fake);
    assert.equal(r.code, 1);
    const q = Object.fromEntries(new URL(fake.sent[0].url).searchParams);
    assert.deepEqual(JSON.parse(q.video_date_info), { date_type: 999, begin_date: '2026-07-31 00:00:00', end_date: '2026-09-28 00:00:00', activity_id: '' }, 'still the 60 days ending yesterday (2026-09-28)');
    assert.equal(q.video_publish_date, '2026-07-31 00:00:00');
    assert.deepEqual([q.begin_date, q.end_date, q.date_type], ['2026/09/21 00:00:00', '2026/09/27 00:00:00', '21'], 'the figures window is the picker\'s');
});

for (const c of CASES) {
    test(`${c.name}: a configuration that cannot be read ends the run with its own error before the page's request — no yesterday as a fallback, nothing sent twice`, async () => {
        for (const [what, f] of Object.entries(configFailures(c.label, { windowName: '近7天' }))) {
            const fake = fakeTransport(() => { throw new Error('must not send'); }, { picker: { config: f.config, status: f.status ?? 200 } });
            const r = await go(c, fake);
            assert.equal(r.code, f.code, `${what}: ${r.err}`);
            assert.match(r.err, f.error, what);
            assert.equal(r.out, '', `${what}: no result`);
            assert.equal(fake.order.length, 1, `${what}: the configuration was asked once, nothing after it`);
            assert.equal(fake.sent.length, 0, what);
        }
    });
}

test('rank-video / video-top: the date configuration is read BEFORE the default category (the page asks its picker before cate_list: video-rank.json record 76 against 83, video-overview.json 84 against 128)', async () => {
    for (const [name, mod] of [['rank-video', rankVideo], ['video-top', videoTop]]) {
        const fake = fakeTransport(JUNK, { picker: true });
        const r = await run(['compass', name], fake, { compass: { [name]: mod } });
        assert.equal(r.code, 1, 'the junk category tree ends the run');
        assert.deepEqual(pathsOf(fake.order), [RANGE, '/compass_api/config_center/category/cate_list'], `${name}: configuration, then the category lookup, nothing else`);
    }
});

// ---- the command that is NOT converted: it has no window to convert ---------------------------------------------------------------------

test('video-hotspot: the board\'s request carries no date at all (the captured request and the page code: the block subscribes to the page\'s date and sends none), so it reads no configuration and its request is what it was', async () => {
    const fake = fakeTransport(JUNK);
    const r = await run(['compass', 'video-hotspot', ...GIVEN.slice(0, 2), '--category-id', '2'], fake, { compass: { 'video-hotspot': videoHotspot } });
    assert.equal(r.code, 1);
    assert.equal(fake.sent.length, 1);
    assert.equal(fake.sent[0].url, OLD['video-hotspot'].url);
    assert.deepEqual(fake.sent[0].headers, OLD['video-hotspot'].headers);
    const keys = [...new URL(fake.sent[0].url).searchParams.keys()];
    assert.deepEqual(keys, ['page_no', 'page_size', 'is_asc', 'industry_id', 'cate_ids', 'sort_field', 'hot_level', 'rank_type'], 'no begin_date, end_date or date_type');
});
