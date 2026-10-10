import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as mod from '../src/commands/compass/card-traffic-sources.mjs';
import { MAX_DEPTH, PAGE_SIZE, PATH, SCENE, figure, sourcesOf } from '../src/commands/compass/card-traffic-sources.mjs';
import { damaged, fakeTransport as baseFakeTransport, readMatrix, run } from './compass-analysis-harness.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';
import { LATEST_EARLY, NOW, RANGE, assertConfigRequest, pathsOf, pickerConfig, withPickerFetch } from './compass-picker-fixtures.mjs';

// 罗盘 商品卡流量分析 — the 流量来源 tree (enter_source_v2). Every number, code and name is made up; the answer's shape is the one the 2026-09-28 capture of the page showed
// (two top-level sources, sub-sources four levels deep, 15 indicators per node, 6 columns in data_head). The harness clock is 2026-09-29 10:00 Beijing: 近7天 = 09-22 … 09-28.

// The command reads its page's date picker first (picker-window.mjs): the stand-in answers the configuration (compass-picker-fixtures.mjs; the last day with data is yesterday of the harness's clock unless
// a test says otherwise), `fake.sent` keeps the command's own requests and `fake.order` lists every request.
const fakeTransport = (handler, picker = true) => baseFakeTransport(handler, { picker });
const cmds = { compass: { 'card-traffic-sources': mod } };
const go = (argv, fake) => run(['compass', 'card-traffic-sources', ...argv], fake, cmds);
const WINDOW = { date_type: '21', end_date: '2026/09/28 00:00:00', begin_date: '2026/09/22 00:00:00' };
const QUERY = { ...WINDOW, is_activity: 'false', activity_id: '', page_no: '1', page_size: '10', is_asc: 'false', flow_split: 'promote', scene_identity: SCENE };
const KEY_ORDER = ['date_type', 'end_date', 'begin_date', 'is_activity', 'activity_id', 'page_no', 'page_size', 'is_asc', 'flow_split', 'scene_identity'];

// the 15 indicators every node of the capture carried, each with the unit word the page's indicator config gives its kind
const INDICATORS = [
    ['pay_amt', 'price'], ['pay_cnt', 'number'], ['pay_ucnt', 'number'], ['prod_click_cnt', 'number'], ['prod_click_show_pv_rate', 'ratio'], ['prod_pay_click_pv_rate', 'ratio'],
    ['prod_pay_click_uv_rate', 'ratio'], ['prod_pay_show_pv_rate', 'ratio'], ['prod_pay_show_uv_rate', 'ratio'], ['prod_show_cnt', 'number'], ['product_click_ucnt', 'number'],
    ['product_click_ucnt_rate', 'ratio'], ['product_gpm', 'price'], ['product_show_ucnt', 'number'], ['refund_amt_rate', 'ratio'],
];
const COLUMNS = ['prod_show_cnt', 'product_click_ucnt', 'pay_amt', 'pay_ucnt', 'prod_pay_show_uv_rate', 'refund_amt_rate'];

let serial = 0;
// node n (the n-th built) has base n × 100: indicator i is base + i (a ratio: (base + i) / 100000), its change (base + i) / 10000 — every figure its own
const index = (base) => Object.fromEntries(INDICATORS.map(([name, word], i) => [name, {
    change_value: { unit: 'ratio', value: (base + i) / 10000 }, index_display: `测试指标${i}`, index_name: name, index_tip: i === 3 ? '' : `测试提示${i}`,
    total_value: {}, value: { unit: word, value: word === 'ratio' ? (base + i) / 100000 : base + i },
}]));
const node = (code, children, total) => {
    serial += 1;
    const n = { head: { enter_source_info: { enter_shop_source: code, enter_shop_source_display: `测试来源${code}` } }, index: index(serial * 100) };
    if (children !== undefined) n.second_enter_shop_source = children;
    if (total !== undefined) n.page_result = { page_no: 1, page_size: 5, total };
    return n;
};
const answer = () => {
    serial = 0;
    const deep = node('src_l3a', [node('src_l4a'), node('src_l4b')], 2);
    const mid = node('src_l2a', [deep, ...Array.from({ length: 4 }, (_, i) => node(`src_l3x${i}`))], 5);
    return {
        st: 0, msg: '',
        data: {
            card_list: [node('src_promote', [mid, node('src_l2b')], 7), node('src_natural')],
            data_head: COLUMNS.map((name, i) => ({ index_display: `测试列${i}`, index_name: name, index_uuid: 7000 + i })),
        },
    };
};
const first = (a) => a.data.card_list[0];

readMatrix({
    command: 'card-traffic-sources', mod, path: PATH,
    picker: { biz: 'shop_traffic_analysis', path: '/shop/traffic-analysis' }, pickerLabel: '罗盘商品卡流量来源',
    expectedQuery: () => QUERY,
    expectedHeaders: { 'x-e2e-platform': 'compass', 'Agw-Js-Conv': 'str' },
    answer,
    expectResult: (r) => {
        assert.equal(r.splitBy, 'promote');
        assert.equal(r.scene, SCENE);
        assert.deepEqual(r.window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-22', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'data_range_map 21' });
        assert.deepEqual(r.columns.map((c) => c.indicator), COLUMNS);
        assert.deepEqual(r.columns[0], { indicator: 'prod_show_cnt', label: '测试列0', uuid: 7000 });
        assert.equal(r.topLevel, 2);
        assert.equal(r.topLevelFull, false, '2 rows of the 10 the page asks for: the top level ended');
        assert.equal(r.nodes, 11);
        assert.deepEqual(r.sources.map((s) => s.source), ['src_promote', 'src_natural']);
        const top = r.sources[0];
        assert.equal(top.name, '测试来源src_promote');
        assert.equal(top.authorId, null);
        assert.equal(top.level, 1);
        assert.deepEqual(top.path, ['src_promote']);
        assert.equal(top.childrenTotal, 7);
        assert.deepEqual(top.children.map((c) => c.source), ['src_l2a', 'src_l2b']);
        const l4 = top.children[0].children[0].children[1];
        assert.deepEqual(l4.path, ['src_promote', 'src_l2a', 'src_l3a', 'src_l4b']);
        assert.equal(l4.level, 4);
        assert.deepEqual(l4.children, []);
        assert.equal(l4.childrenTotal, null, 'no page_result: no count, not 0');
        // src_promote is the 10th node built: base 1000
        assert.deepEqual(top.metrics.pay_amt, { value: 1000, unit: 'fen', unitCode: 'price', changeRatio: 0.1, changeUnitCode: 'ratio' });
        assert.deepEqual(top.metrics.prod_click_show_pv_rate, { value: 0.01004, unit: 'ratio', unitCode: 'ratio', changeRatio: 0.1004, changeUnitCode: 'ratio' });
        assert.deepEqual(top.metrics.pay_cnt, { value: 1001, unit: 'count', unitCode: 'number', changeRatio: 0.1001, changeUnitCode: 'ratio' });
        assert.deepEqual(r.sources[1].metrics.pay_amt, { value: 1100, unit: 'fen', unitCode: 'price', changeRatio: 0.11, changeUnitCode: 'ratio' }, 'src_natural is the 11th');
        assert.equal(Object.keys(top.metrics).length, 15);
        assert.equal(r.indicators.length, 15);
        assert.deepEqual(r.indicators[0], { indicator: 'pay_amt', label: '测试指标0', definition: '测试提示0' });
        assert.equal(r.indicators[3].definition, null, 'an empty hover text is null');
        // the top node counts 7 sub-sources and carries 2: the rest is behind the page's drawer
        assert.equal(r.complete, false);
        assert.deepEqual(r.moreSources, [{ path: ['src_promote'], shown: 2, total: 7 }]);
    },
    emptyAnswer: () => ({ st: 0, msg: '', data: { card_list: [], data_head: [] } }),
    expectEmpty: (r) => {
        assert.deepEqual(r.sources, []);
        assert.equal(r.topLevel, 0);
        assert.equal(r.topLevelFull, false);
        assert.equal(r.complete, true);
    },
    breakers: {
        'data_head missing': (a) => { delete a.data.data_head; },
        'data_head an object': (a) => { a.data.data_head = {}; },
        'a column without its indicator': (a) => { delete a.data.data_head[1].index_name; },
        'a column with an empty indicator': (a) => { a.data.data_head[1].index_name = ''; },
        'a column uuid as text': (a) => { a.data.data_head[1].index_uuid = '7001'; },
        'a column label missing': (a) => { delete a.data.data_head[1].index_display; },
        'card_list missing': (a) => { delete a.data.card_list; },
        'card_list an object': (a) => { a.data.card_list = {}; },
        'a node that is null': (a) => { a.data.card_list[1] = null; },
        'a node without head': (a) => { delete first(a).head; },
        'a head naming neither a source nor an author': (a) => { first(a).head = { other_info: {} }; },
        'a source without its code': (a) => { first(a).head.enter_source_info.enter_shop_source = ''; },
        'a source code that is a number': (a) => { first(a).head.enter_source_info.enter_shop_source = 5; },
        'a source without its display name': (a) => { delete first(a).head.enter_source_info.enter_shop_source_display; },
        'a node without index': (a) => { delete first(a).index; },
        'an empty index': (a) => { first(a).index = {}; },
        'an indicator entry that is text': (a) => { first(a).index.pay_amt = 'x'; },
        'an indicator without its value cell': (a) => { delete first(a).index.pay_amt.value; },
        'a value as text': (a) => { first(a).index.pay_amt.value.value = '1000'; },
        'a unit that is a number': (a) => { first(a).index.pay_amt.value.unit = 3; },
        'a change_value that is text': (a) => { first(a).index.pay_amt.change_value = '0.1'; },
        'a change ratio as text': (a) => { first(a).index.pay_amt.change_value.value = '0.1'; },
        'an index_display that is a number': (a) => { first(a).index.pay_amt.index_display = 3; },
        'an index_name that is a number': (a) => { first(a).index.pay_amt.index_name = 5; },
        'an index_tip that is a number': (a) => { first(a).index.pay_amt.index_tip = 5; },
        'a total_value that is text': (a) => { first(a).index.pay_amt.total_value = 'x'; },
        'sub-sources that are an object': (a) => { first(a).second_enter_shop_source = {}; },
        'a sub-source that is null': (a) => { first(a).second_enter_shop_source[1] = null; },
        'a deeper node without index': (a) => { delete first(a).second_enter_shop_source[0].second_enter_shop_source[0].index; },
        'page_result total as words': (a) => { first(a).page_result.total = 'many'; },
        'page_result total negative': (a) => { first(a).page_result.total = -1; },
        'page_result that is a list': (a) => { first(a).page_result = []; },
    },
    rawBreak: (a) => { delete a.data.card_list; },
});

test('card-traffic-sources: the query keys go out in the captured order (the page\'s date state first, then the table\'s own fields)', async () => {
    const fake = fakeTransport(answer);
    const r = await go([], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([...new URL(fake.sent[0].url).searchParams.keys()], KEY_ORDER);
    assert.equal(new URL(fake.sent[0].url).searchParams.get('sort_field'), null, 'no sort chosen: sort_field is left out, as on the capture');
});

test('card-traffic-sources: every node\'s count is compared with what it carries — a node at any level that counts more is listed; one that counts fewer or the same is not', async () => {
    const a = answer();
    first(a).page_result.total = 2; // the top node now carries all it counts
    first(a).second_enter_shop_source[0].page_result.total = 9; // a level-2 node counts more than its 5
    const r = await go([], fakeTransport(() => a));
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().complete, false);
    assert.deepEqual(r.json().moreSources, [{ path: ['src_promote', 'src_l2a'], shown: 5, total: 9 }]);
    const b = answer();
    first(b).page_result.total = 0; // fewer than it carries: nothing hidden
    const all = await go([], fakeTransport(() => b));
    assert.equal(all.json().complete, true);
    assert.deepEqual(all.json().moreSources, []);
});

test('card-traffic-sources: a top level that fills the 10 rows the page asks for may go on (it carries no total): topLevelFull, and complete is false although no node counts more', async () => {
    const full = (n) => ({ st: 0, msg: '', data: { card_list: Array.from({ length: n }, (_, i) => node(`src_top${i}`)), data_head: [] } });
    const ten = await go([], fakeTransport(() => full(10)));
    assert.equal(ten.code, 0, ten.err);
    assert.deepEqual([ten.json().topLevel, ten.json().topLevelFull, ten.json().complete, ten.json().moreSources], [10, true, false, []]);
    const nine = await go([], fakeTransport(() => full(9)));
    assert.deepEqual([nine.json().topLevel, nine.json().topLevelFull, nine.json().complete], [9, false, true]);
    assert.equal(PAGE_SIZE, 10, 'the page asks for 10 top-level rows');
});

test('card-traffic-sources: a value the platform marks "nan" or does not send is null (never 0), an unknown unit word keeps its word with no name, an empty word is no unit', async () => {
    const a = answer();
    first(a).index.pay_amt.value = { unit: 'nan', value: 0 };
    first(a).index.pay_cnt.value = { unit: 'number' };
    first(a).index.pay_ucnt.value = { unit: 'percent', value: 12 };
    first(a).index.prod_click_cnt.value = { unit: '', value: 5 };
    delete first(a).index.prod_show_cnt.change_value;
    first(a).index.product_gpm.change_value = { unit: 'nan' };
    const r = await go([], fakeTransport(() => a));
    assert.equal(r.code, 0, r.err);
    const m = r.json().sources[0].metrics;
    assert.deepEqual(m.pay_amt, { value: null, unit: null, unitCode: 'nan', changeRatio: 0.1, changeUnitCode: 'ratio' });
    assert.deepEqual(m.pay_cnt, { value: null, unit: 'count', unitCode: 'number', changeRatio: 0.1001, changeUnitCode: 'ratio' });
    assert.deepEqual(m.pay_ucnt, { value: 12, unit: null, unitCode: 'percent', changeRatio: 0.1002, changeUnitCode: 'ratio' });
    assert.deepEqual(m.prod_click_cnt, { value: 5, unit: null, unitCode: null, changeRatio: 0.1003, changeUnitCode: 'ratio' });
    assert.deepEqual([m.prod_show_cnt.changeRatio, m.prod_show_cnt.changeUnitCode], [null, null], 'no change_value: no change and no word');
    assert.deepEqual([m.product_gpm.changeRatio, m.product_gpm.changeUnitCode], [null, 'nan'], '"nan": no change, the word kept');
    const b = answer();
    first(b).index.pay_amt.change_value = { unit: 'number', value: -3 };
    const n = await go([], fakeTransport(() => b));
    assert.deepEqual([n.json().sources[0].metrics.pay_amt.changeRatio, n.json().sources[0].metrics.pay_amt.changeUnitCode], [-3, 'number'], 'the change comes with the word the page formats it by');
    assert.deepEqual(figure({ unit: 'ratio', value: 0 }, 'x', 'v'), { value: 0, unit: 'ratio', unitCode: 'ratio' }, 'a real 0 stays 0');
});

test('card-traffic-sources: a node that is a cooperating author (page code only) is read with its author id; an author id that is not an id is a changed answer', async () => {
    const a = answer();
    first(a).second_enter_shop_source[1].head = { author_info: { author_id: '2000000000000000101' } };
    const r = await go([], fakeTransport(() => a));
    assert.equal(r.code, 0, r.err);
    const author = r.json().sources[0].children[1];
    assert.deepEqual([author.source, author.name, author.authorId], [null, null, '2000000000000000101']);
    assert.deepEqual(author.path, ['src_promote', 'author:2000000000000000101']);
    const bad = await go([], fakeTransport(() => damaged(a, (x) => { first(x).second_enter_shop_source[1].head.author_info.author_id = 'abc'; })));
    assert.equal(bad.code, 1);
    assert.match(bad.err, /SCHEMA_MISMATCH.*author_id is not an id/);
    const big = await go([], fakeTransport(() => damaged(a, (x) => { first(x).second_enter_shop_source[1].head.author_info.author_id = 2 ** 60; })));
    assert.equal(big.code, 1, 'an id above 2^53 cannot be read exactly');
});

test('card-traffic-sources: a tree deeper than the guard is a changed answer, not a long walk; the guard sits above the capture\'s four levels', async () => {
    assert.ok(MAX_DEPTH >= 4);
    const chain = (depth) => { let n = node(`src_d${depth}`); for (let d = depth - 1; d >= 1; d -= 1) n = node(`src_d${d}`, [n]); return n; };
    const ok = await go([], fakeTransport(() => ({ st: 0, msg: '', data: { card_list: [chain(MAX_DEPTH)], data_head: [] } })));
    assert.equal(ok.code, 0, ok.err);
    assert.equal(ok.json().nodes, MAX_DEPTH);
    const deep = await go([], fakeTransport(() => ({ st: 0, msg: '', data: { card_list: [chain(MAX_DEPTH + 1)], data_head: [] } })));
    assert.equal(deep.code, 1);
    assert.match(deep.err, /SCHEMA_MISMATCH.*deeper than 8 levels/);
});

test('card-traffic-sources: the projection is the same function the run uses, and --raw still checks the whole tree', async () => {
    const a = answer();
    assert.equal(sourcesOf(a).nodes, 11);
    const broken = await go(['--raw'], fakeTransport(() => damaged(a, (x) => { delete first(x).second_enter_shop_source[0].second_enter_shop_source[0].second_enter_shop_source[0].index; })));
    assert.equal(broken.code, 1, 'a level-4 node without its index fails --raw too');
    assert.match(broken.err, /SCHEMA_MISMATCH/);
});

test('card-traffic-sources: help names the request, the window, the split and its scene, the drawer it does not open and what was not verified', () => {
    assert.match(mod.help, /enter_source_v2/);
    assert.match(mod.help, /近7天/);
    assert.match(mod.help, /flow_split promote/);
    assert.match(mod.help, new RegExp(SCENE));
    assert.match(mod.help, /drawer/);
    assert.match(mod.help, /Not verified: .*HTTP form/);
});

// ---- the command reads its page's date picker first ---------------------------------------------------------------------------------------
// The 商品卡流量分析 page (/shop/traffic-analysis) asks GET data_range_v2 for three pickers when it loads - shop_product_list, shop_traffic_analysis and shop_traffic_analysis_portrait, all with that path (capture
// card-traffic.json, records 82, 84, 85; core_data at 91 and enter_source_v2 at 92). The page's code says which one the flow tab's requests follow: shop_traffic_analysis (shop_traffic_analysis.283f2b3c.js @114765) is the flow
// tab's picker, whose onChange writes the store's `date` (@3400, @116163) that both core_data (@12129) and enter_source_v2 (@81274, @91741) are asked with; shop_traffic_analysis_portrait (@114822) is the 人群画像 tab's and
// shop_product_list (@46848) the source-detail drawer's. At 02:38 on 2026-10-10 this command, which sent a window ending "yesterday" by the clock, was refused: st 100008 「日期校验失败」.

const SOURCES_PICKER = { biz: 'shop_traffic_analysis', path: '/shop/traffic-analysis' };
/** The request this command sent before it read the configuration, with the test clock (captured from the parent commit): the usual case must still send exactly this. */
const SOURCES_URL_BEFORE = 'https://compass.jinritemai.com/compass_api/shop/product_card/shelves_analysis/enter_source_v2?date_type=21&end_date=2026%2F09%2F28+00%3A00%3A00&begin_date=2026%2F09%2F22+00%3A00%3A00&is_activity=false&activity_id=&page_no=1&page_size=10&is_asc=false&flow_split=promote&scene_identity=shop_traffic_analysis_enter_source_promote';

test('card-traffic-sources: the first request is the page\'s date configuration (shop_traffic_analysis, /shop/traffic-analysis); the tree is asked second with the dates it gives - a last day with data two days before today, and the request does not carry yesterday', async () => {
    const fake = fakeTransport(answer, { config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await go([], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(fake.order), [RANGE, PATH], 'the configuration alone first, then the tree');
    assertConfigRequest(fake.order[0], SOURCES_PICKER);
    assert.deepEqual(mod.PICKER, SOURCES_PICKER);
    assert.deepEqual(Object.fromEntries(new URL(fake.sent[0].url).searchParams), { ...QUERY, date_type: '21', end_date: '2026/09/27 00:00:00', begin_date: '2026/09/21 00:00:00' });
    assert.deepEqual([...new URL(fake.sent[0].url).searchParams.keys()], KEY_ORDER, 'the captured key order is kept');
    assert.doesNotMatch(fake.sent[0].url, /2026%2F09%2F28/, 'yesterday (2026-09-28) is not asked for');
    assert.deepEqual(r.json().window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-21', end: '2026-09-27', latestDate: '2026-09-27', endsYesterday: false, from: 'data_range_map 21' });
    assert.equal(r.err, '[WINDOW_NOT_YESTERDAY] 罗盘商品卡流量来源: the platform has data up to 2026-09-27; the 近7天 window is 2026-09-21 … 2026-09-27 — yesterday\'s data (2026-09-28) is not ready yet\n');
});

test('card-traffic-sources: with a last day with data of yesterday the request is byte-for-byte the one sent before the configuration was read (the app\'s two headers included), and the run is silent', async () => {
    const fake = fakeTransport(answer);
    const r = await go([], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(fake.order), [RANGE, PATH]);
    assert.equal(fake.sent[0].url, SOURCES_URL_BEFORE);
    assert.equal(fake.sent[0].method, 'GET');
    assert.equal(fake.sent[0].body, null);
    assert.deepEqual(fake.sent[0].headers, [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']]);
    assert.equal(r.err, '');
    const bare = fakeTransport(answer, { config: pickerConfig({ without: [21] }) });
    const b = await go([], bare);
    assert.equal(bare.sent[0].url, SOURCES_URL_BEFORE, 'the picker\'s own rule without an entry for 近7天: the 7 days ending the last day with data - the same window');
    assert.equal(b.json().window.from, 'max_date − 6 days');
});

test('card-traffic-sources over HTTP: the configuration read is a platform request of the same transport - the calls are the configuration, then the tree, and platformRequests is 2', async () => {
    const f = fakeFetch(withPickerFetch(answer));
    const r = await runHttp(['compass', 'card-traffic-sources', '--transport', 'http', '--session-file', sessionAt(['compass'])], { fetch: f, extra: { commands: cmds, now: NOW } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(f.calls.map((c) => new URL(c.url).pathname), [RANGE, PATH]);
    assert.equal(r.json().transport.kind, 'http');
    assert.equal(r.json().transport.platformRequests, 2, 'one transport carried both requests, and counted both');
});

test('card-traffic-sources: --raw changes nothing about the window; the configuration is read once and the note is one', async () => {
    const fake = fakeTransport(answer, { config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await go(['--raw'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(fake.order), [RANGE, PATH]);
    assert.equal(r.json().window.endsYesterday, false);
    assert.equal(r.err.split('\n').filter(Boolean).length, 1);
});

test('card-traffic-sources: help says where the window comes from - the picker, the live refusal, the note, a configuration that cannot be read - and what was not seen', () => {
    const h = mod.help;
    assert.match(h, /data_type\s+shop_traffic_analysis,\s+path\s+\/shop\/traffic-analysis/, 'the picker\'s data_type and path');
    assert.match(h, /data_range_map|min_date/);
    assert.match(h, /found\s+live\s+at\s+02:38\s+on\s+2026-10-10/i);
    assert.match(h, /\[WINDOW_NOT_YESTERDAY\]/);
    assert.match(h, /latestDate/);
    assert.match(h, /nothing\s+falls\s+back\s+to\s+"yesterday"/);
    assert.match(h, /compass date-windows --biz shop_traffic_analysis --path \/shop\/traffic-analysis/);
    assert.match(h, /Not verified: .*other\s+days\s+than\s+those\s+runs/s);
});
