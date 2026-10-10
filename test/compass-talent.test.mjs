import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as talentOverview from '../src/commands/compass/talent-overview.mjs';
import * as talentAudience from '../src/commands/compass/talent-audience.mjs';
import * as talentSearch from '../src/commands/compass/talent-search.mjs';
import * as talentList from '../src/commands/compass/talent-list.mjs';
import { NOW, fakeTransport, listMatrix, query, readMatrix, run } from './compass-analysis-harness.mjs';
import { pickerAnswered } from './compass-picker-answered.mjs';
import {
    LATEST_EARLY, RANGE, addDays, assertConfigRequest, configFailures, dataCalls, pathsOf, pickerConfig, withPickerFetch,
} from './compass-picker-fixtures.mjs';
import { fakeFetch, run as runHttpMain, sessionAt } from './http-helpers.mjs';

// `compass talent-overview | talent-audience | talent-search | talent-list` (CP-09) against a stand-in platform. Every id, name and number here is made up; the shapes are the
// ones the 2026-09-28 page captures showed. The sections are tested as one request per part (readMatrix with --part), then together; the list with the listing matrix.
//
// The test clock is 2026-09-29 10:00 Beijing time: the last 7 days are 2026-09-22 … 2026-09-28, the requests carry date_type 21 and end_date "2026/09/28 00:00:00".
//
// The four commands read their page's date picker first (src/commands/compass/picker-window.mjs): the 合作达人 data page (/shop/talent-core-analysis, picker shop_author_cooperate) for the three
// sections, the 合作达人 list page (/shop/talent-list, picker shop_author_cooperate_list) for the list. The usual configuration the stand-in platform answers has its last day with data on
// yesterday of the clock, so the windows below are the usual ones; the section at the end of the file runs the commands with a last day with data two days before today.

const COMMANDS = { compass: { 'talent-overview': talentOverview, 'talent-audience': talentAudience, 'talent-search': talentSearch, 'talent-list': talentList } };
const DAYS = ['09/22', '09/23', '09/24', '09/25', '09/26', '09/27', '09/28'];
const WINDOW = { dateType: '21', dateTypeName: '近7天', begin: '2026-09-22', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'data_range_map 21' };
// the pickers, as literals: the page asks GET data_range_v2 with these two values (the captures talent-core.json record 67 and talent-list.json record 62)
const CORE_PICKER = { biz: 'shop_author_cooperate', path: '/shop/talent-core-analysis' };
const LIST_PICKER = { biz: 'shop_author_cooperate_list', path: '/shop/talent-list' };
const WINDOW_QUERY = { date_type: '21', end_date: '2026/09/28 00:00:00' };
const CONV = [['Agw-Js-Conv', 'str']];
const base = (data) => ({ BaseResp: { StatusCode: 0, StatusMessage: '' }, st: 0, msg: '', data });
const unitName = { price: 'fen', number: 'count', ratio: 'ratio' };

// ---- cards of the overview and user sections ----------------------------------------------------------------------------------------

const CHANNELS = [['product_card', '测试商品卡'], ['video', '测试短视频'], ['live', '测试直播'], ['other_content', '测试其他']];
const CHILDREN = [['live', 1], ['video', 2], ['product_card', 3]];
const points = (name, display, values, days = DAYS) => values.map((v, i) => ({ date_time: 0, display_name: display, horizontal: days[i], point_name: name, vertical: v }));
const BENCH = [0.25, 0.375, 0.5, 0.125];

const cardOf = ({ name, unit, k }, days = DAYS) => ({
    benchmark: { unit: 'ratio', value: BENCH[k] },
    channel_trend: CHANNELS.flatMap(([ch, display], c) => points(ch, display, days.map((_, d) => (k + 1) * 1000 + c * 100 + d), days)),
    child_cards: CHILDREN.map(([ch, n]) => ({
        benchmark: { unit: 'ratio', value: 0.0625 * n }, hover_tip: '', index_display: `测试${name}${ch}`, ...(n === 1 ? { index_level: 1 } : {}), index_name: name, index_type: ch,
        value: { unit, value: (k + 1) * 100 + n },
    })),
    hover_tip: `说明${name}`, index_display: `标签${name}`, index_name: name, index_type: '',
    trend: points(name, `标签${name}`, days.map((_, d) => (k + 1) * 10 + d), days),
    value: { unit, value: (k + 1) * 777 },
});

const expectedCard = ({ name, unit, k }, days = DAYS) => ({
    indicator: name, label: `标签${name}`, tip: `说明${name}`,
    value: { value: (k + 1) * 777, unit: unitName[unit], unitCode: unit }, benchmark: { value: BENCH[k], unit: 'ratio', unitCode: 'ratio' },
    trend: days.map((label, d) => ({ label, value: (k + 1) * 10 + d })),
    channels: CHANNELS.map(([channel, label], c) => ({ channel, label, points: days.map((l, d) => ({ label: l, value: (k + 1) * 1000 + c * 100 + d })) })),
    children: CHILDREN.map(([channel, n]) => ({
        channel, label: `测试${name}${channel}`, tip: null, level: n === 1 ? 1 : null, value: { value: (k + 1) * 100 + n, unit: unitName[unit], unitCode: unit },
        benchmark: { value: 0.0625 * n, unit: 'ratio', unitCode: 'ratio' },
    })),
});

const OVERVIEW_CARDS = [
    { name: 'coop_author_pay_amt', unit: 'price', k: 0 }, { name: 'coop_author_refund_amt', unit: 'price', k: 1 },
    { name: 'coop_author_pay_ucnt', unit: 'number', k: 2 }, { name: 'coop_author_intent_pay_ucnt', unit: 'number', k: 3 },
];
const AUDIENCE_CARDS = [{ name: 'author_potential_ucnt', unit: 'number', k: 0 }, { name: 'author_new_ucnt', unit: 'number', k: 1 }, { name: 'author_old_ucnt', unit: 'number', k: 2 }];
const cardsAnswer = (specs) => () => base(specs.map((spec) => cardOf(spec)));
const at = (i, fn) => (a) => fn(a.data[i], a);

/** The contract violations of a card list, as the matrix names them; `n` cards in the answer. */
const cardBreakers = () => ({
    'BaseResp missing': (a) => { delete a.BaseResp; },
    'BaseResp code 5': (a) => { a.BaseResp.StatusCode = 5; },
    'data an object': (a) => { a.data = {}; },
    'a card that is a string': (a) => { a.data[0] = 'x'; },
    'a card that is null': (a) => { a.data[0] = null; },
    'index_name missing': at(0, (c) => { delete c.index_name; }),
    'index_name empty': at(0, (c) => { c.index_name = ''; }),
    'index_display missing': at(0, (c) => { delete c.index_display; }),
    'hover_tip missing': at(0, (c) => { delete c.hover_tip; }),
    'value missing': at(0, (c) => { delete c.value; }),
    'value without a unit': at(0, (c) => { delete c.value.unit; }),
    'value in text': at(0, (c) => { c.value.value = '5'; }),
    'value with a numeric unit': at(0, (c) => { c.value.unit = 3; }),
    'benchmark missing': at(0, (c) => { delete c.benchmark; }),
    'benchmark in text': at(0, (c) => { c.benchmark.value = '0.1'; }),
    'trend missing': at(0, (c) => { delete c.trend; }),
    'trend an object': at(0, (c) => { c.trend = {}; }),
    'trend with six days': at(0, (c) => { c.trend.pop(); }),
    'trend with eight days': at(0, (c) => { c.trend.push({ ...c.trend[0] }); }),
    'a trend day off by one': at(0, (c) => { c.trend[3].horizontal = '09/26'; }),
    'a trend day out of order': at(0, (c) => { [c.trend[0], c.trend[1]] = [c.trend[1], c.trend[0]]; }),
    'a trend label that is not MM/DD': at(0, (c) => { c.trend[0].horizontal = '2026-09-22'; }),
    'a trend point that is null': at(0, (c) => { c.trend[0] = null; }),
    'a trend point named after another indicator': at(0, (c) => { c.trend[2].point_name = 'other_indicator'; }),
    'a trend value in text': at(0, (c) => { c.trend[0].vertical = '5'; }),
    'a trend value missing': at(0, (c) => { delete c.trend[0].vertical; }),
    'channel_trend missing': at(0, (c) => { delete c.channel_trend; }),
    'channel_trend an object': at(0, (c) => { c.channel_trend = {}; }),
    'a channel point that is null': at(0, (c) => { c.channel_trend[0] = null; }),
    'a channel point without point_name': at(0, (c) => { delete c.channel_trend[0].point_name; }),
    'a channel that misses a day': at(0, (c) => { c.channel_trend.splice(3, 1); }),
    'a channel with two display_names': at(0, (c) => { c.channel_trend[2].display_name = '另一个名字'; }),
    'a channel day off by one': at(0, (c) => { c.channel_trend[9].horizontal = '09/30'; }),
    'a channel value in text': at(0, (c) => { c.channel_trend[0].vertical = '5'; }),
    'child_cards missing': at(0, (c) => { delete c.child_cards; }),
    'child_cards an object': at(0, (c) => { c.child_cards = {}; }),
    'a child that is a string': at(0, (c) => { c.child_cards[0] = 'x'; }),
    'a child of another indicator': at(0, (c) => { c.child_cards[1].index_name = 'other_indicator'; }),
    'a child without index_type': at(0, (c) => { delete c.child_cards[0].index_type; }),
    // an empty name is a missing name, never a quiet null (talent-common needName; finding F4)
    'a child whose index_type is empty': at(0, (c) => { c.child_cards[0].index_type = ''; }),
    'a channel point whose point_name is empty': at(0, (c) => { c.channel_trend[0].point_name = ''; }),
    'a child without index_display': at(0, (c) => { delete c.child_cards[0].index_display; }),
    'a child without value': at(0, (c) => { delete c.child_cards[0].value; }),
    'a child without benchmark': at(0, (c) => { delete c.child_cards[0].benchmark; }),
    'a child index_level that is fractional': at(0, (c) => { c.child_cards[0].index_level = 1.5; }),
    'a child index_level in text': at(0, (c) => { c.child_cards[0].index_level = '1'; }),
});

// ---- top lists ---------------------------------------------------------------------------------------------------------------------

const AUTHORS = [['7000000000001', 9000, 0.5], ['7000000000002', 4500, 0.25], ['7000000000003', 2250, 0.125]];
const topAnswer = (unit) => () => base({
    data_head: ['rank', 'author_item', 'val', 'ratio', 'opt'].map((n) => ({ index_display: `头${n}`, index_name: n })),
    data_result: AUTHORS.map(([id, v, r], i) => ({
        author_item: { cover_url: `https://example.invalid/c${i}.png`, id, name: `测试达人${i + 1}`, short_id: `test_${i + 1}` }, rank: i + 1, ratio: { unit: 'ratio', value: r }, val: { unit, value: v },
    })),
});
const expectedTop = (indicator, unit) => ({
    indicator,
    heads: ['rank', 'author_item', 'val', 'ratio', 'opt'].map((n) => ({ indicator: n, label: `头${n}` })),
    rows: AUTHORS.map(([id, v, r], i) => ({
        rank: i + 1, authorId: id, name: `测试达人${i + 1}`, shortId: `test_${i + 1}`, value: { value: v, unit: unitName[unit], unitCode: unit }, share: r,
    })),
});
const row = (i, fn) => (a) => fn(a.data.data_result[i], a.data);
const topBreakers = () => ({
    'BaseResp missing': (a) => { delete a.BaseResp; },
    'data_head missing': (a) => { delete a.data.data_head; },
    'data_head an object': (a) => { a.data.data_head = {}; },
    'a head that is a string': (a) => { a.data.data_head[0] = 'x'; },
    'a head without index_name': (a) => { delete a.data.data_head[0].index_name; },
    'a head whose index_name is empty': (a) => { a.data.data_head[0].index_name = ''; },
    'a head without index_display': (a) => { delete a.data.data_head[0].index_display; },
    'data_result missing': (a) => { delete a.data.data_result; },
    'data_result an object': (a) => { a.data.data_result = {}; },
    'a row that is null': row(0, (r, d) => { d.data_result[0] = null; }),
    'author_item missing': row(0, (r) => { delete r.author_item; }),
    'an author id missing': row(0, (r) => { delete r.author_item.id; }),
    'an author id that is not digits': row(0, (r) => { r.author_item.id = 'abc'; }),
    'an author id above 2^53': row(0, (r) => { r.author_item.id = 7000000000000000001; }),
    'an author name missing': row(0, (r) => { delete r.author_item.name; }),
    'a short_id missing': row(0, (r) => { delete r.author_item.short_id; }),
    'rank missing': row(0, (r) => { delete r.rank; }),
    'rank in text': row(0, (r) => { r.rank = '1'; }),
    'ranks not ascending': row(1, (r) => { r.rank = 1; }),
    'the same author twice': row(1, (r) => { r.author_item.id = AUTHORS[0][0]; }),
    'a share above 1': row(0, (r) => { r.ratio.value = 1.5; }),
    'a negative share': row(0, (r) => { r.ratio.value = -0.5; }),
    'a share in another unit': row(0, (r) => { r.ratio.unit = 'number'; }),
    'ratio missing': row(0, (r) => { delete r.ratio; }),
    'val missing': row(0, (r) => { delete r.val; }),
    'val in text': row(0, (r) => { r.val.value = '9000'; }),
    'values in two units': row(1, (r) => { r.val.unit = 'ratio'; }),
});

const usageParts = [['--part', 'other'], ['--part', 'constructor'], ['--part', ''], ['--window', '30'], ['--index-name', 'x'], ['--channel-type', 'video']];

const expectWindow = (res) => assert.deepEqual(res.window, WINDOW);

// ---- talent-overview ------------------------------------------------------------------------------------------------------------------

// the cards carry the window's days, so this matrix cannot hand the picker to the harness (see compass-picker-answered.mjs): it runs on a copy of the command that answers its date
// configuration itself, and the tests a picker command gets are written below for these cards with answers built for the window the request carries
readMatrix({
    command: 'talent-overview', label: '--part cards', argv: ['--part', 'cards'], mod: pickerAnswered(talentOverview), path: talentOverview.PATHS.cards,
    expectedQuery: () => WINDOW_QUERY, answer: cardsAnswer(OVERVIEW_CARDS), rawOf: (a) => ({ cards: a }),
    emptyAnswer: () => base([]), expectEmpty: (res) => assert.deepEqual(res.cards, []),
    expectResult: (res) => {
        assert.deepEqual(Object.keys(res).filter((k) => !['site', 'command', 'transport'].includes(k)), ['window', 'cards'], 'only the part asked for');
        expectWindow(res);
        assert.deepEqual(res.cards, OVERVIEW_CARDS.map((spec) => expectedCard(spec)));
        assert.equal(new Set(res.cards.map((c) => c.value.value)).size, 4, 'the fixture tells its cards apart');
    },
    breakers: cardBreakers(), extraUsage: usageParts,
});

readMatrix({
    command: 'talent-overview', label: '--part top', argv: ['--part', 'top'], mod: talentOverview, path: talentOverview.PATHS.top,
    picker: CORE_PICKER, pickerLabel: '罗盘合作达人数据概览',
    expectedQuery: () => ({ ...WINDOW_QUERY, index_name: 'coop_author_pay_amt', channel_type: 'live', content_type: 'author' }),
    answer: topAnswer('price'), rawOf: (a) => ({ top: a }),
    emptyAnswer: () => base({ data_head: [], data_result: [] }), expectEmpty: (res) => assert.deepEqual(res.top, { indicator: 'coop_author_pay_amt', heads: [], rows: [] }),
    expectResult: (res) => {
        assert.deepEqual(Object.keys(res).filter((k) => !['site', 'command', 'transport'].includes(k)), ['window', 'top']);
        expectWindow(res);
        assert.deepEqual(res.top, expectedTop('coop_author_pay_amt', 'price'));
    },
    breakers: topBreakers(), extraUsage: usageParts,
});

// ---- talent-audience ------------------------------------------------------------------------------------------------------------------

readMatrix({
    command: 'talent-audience', label: '--part cards', argv: ['--part', 'cards'], mod: pickerAnswered(talentAudience), path: talentAudience.PATHS.cards,
    expectedQuery: () => WINDOW_QUERY, answer: cardsAnswer(AUDIENCE_CARDS), rawOf: (a) => ({ cards: a }),
    emptyAnswer: () => base([]), expectEmpty: (res) => assert.deepEqual(res.cards, []),
    expectResult: (res) => {
        expectWindow(res);
        assert.deepEqual(res.cards, AUDIENCE_CARDS.map((spec) => expectedCard(spec)));
        assert.deepEqual(res.cards.map((c) => c.value.unit), ['count', 'count', 'count']);
    },
    breakers: cardBreakers(), extraUsage: usageParts,
});

readMatrix({
    command: 'talent-audience', label: '--part top', argv: ['--part', 'top'], mod: talentAudience, path: talentAudience.PATHS.top,
    picker: CORE_PICKER, pickerLabel: '罗盘合作达人用户分析',
    expectedQuery: () => ({ ...WINDOW_QUERY, index_name: 'author_potential_ucnt', channel_type: 'live', content_type: 'author' }),
    answer: topAnswer('number'), rawOf: (a) => ({ top: a }),
    expectResult: (res) => {
        expectWindow(res);
        assert.deepEqual(res.top, expectedTop('author_potential_ucnt', 'number'));
    },
    breakers: topBreakers(), extraUsage: usageParts,
});

// ---- talent-search --------------------------------------------------------------------------------------------------------------------

const SEARCH = [['search_pay_amt', 'price', 5000], ['search_exp_ucnt', 'number', 300], ['search_pay_exp_rate', 'ratio', 0.0625]];
const SHARES = [['live', 0.5], ['video', 0.375], ['product_card', 0.125]];
const searchAnswer = () => base(SEARCH.map(([name, unit, value], k) => ({
    benchmark: { unit: 'ratio', value: BENCH[k] }, hover_tip: k === 2 ? '' : `说明${name}`, index_display: `标签${name}`, index_level: 1,
    index_list: SHARES.map(([ch, share]) => ({ display: `测试${ch}${k}`, name: ch, value: { unit: 'ratio', value: share } })),
    index_name: name, index_type: '', value: { unit, value },
})));
const keywordsAnswer = () => base([
    { hover_tip: '', index_display: '测试词一', index_name: '', index_type: '', value: { unit: 'ratio', value: 0.25 } },
    { hover_tip: '说明二', index_display: '测试词二', index_name: '', index_type: '', value: { unit: 'ratio', value: 0.125 } },
]);
const searchBreakers = () => ({
    'BaseResp missing': (a) => { delete a.BaseResp; },
    'data an object': (a) => { a.data = {}; },
    'a card that is a string': (a) => { a.data[0] = 'x'; },
    'index_name missing': at(0, (c) => { delete c.index_name; }),
    'index_display missing': at(0, (c) => { delete c.index_display; }),
    'hover_tip missing': at(0, (c) => { delete c.hover_tip; }),
    'value missing': at(0, (c) => { delete c.value; }),
    'value in text': at(0, (c) => { c.value.value = '5'; }),
    'benchmark missing': at(0, (c) => { delete c.benchmark; }),
    'index_level fractional': at(0, (c) => { c.index_level = 0.5; }),
    'index_list missing': at(0, (c) => { delete c.index_list; }),
    'index_list an object': at(0, (c) => { c.index_list = {}; }),
    'an index_list entry that is a string': at(0, (c) => { c.index_list[0] = 'x'; }),
    'an index_list entry without name': at(0, (c) => { delete c.index_list[0].name; }),
    'an index_list entry without display': at(0, (c) => { delete c.index_list[0].display; }),
    'an index_list entry without value': at(0, (c) => { delete c.index_list[0].value; }),
    'an index_list value in text': at(0, (c) => { c.index_list[0].value.value = '0.5'; }),
});

readMatrix({
    command: 'talent-search', label: '--part cards', argv: ['--part', 'cards'], mod: talentSearch, path: talentSearch.PATHS.cards,
    picker: CORE_PICKER, pickerLabel: '罗盘合作达人搜索分析',
    expectedQuery: () => WINDOW_QUERY, answer: searchAnswer, rawOf: (a) => ({ cards: a }),
    emptyAnswer: () => base([]), expectEmpty: (res) => assert.deepEqual(res.cards, []),
    expectResult: (res) => {
        assert.deepEqual(Object.keys(res).filter((k) => !['site', 'command', 'transport'].includes(k)), ['window', 'cards']);
        expectWindow(res);
        assert.deepEqual(res.cards, SEARCH.map(([name, unit, value], k) => ({
            indicator: name, label: `标签${name}`, tip: k === 2 ? null : `说明${name}`, level: 1,
            value: { value, unit: unitName[unit], unitCode: unit }, benchmark: { value: BENCH[k], unit: 'ratio', unitCode: 'ratio' },
            breakdown: SHARES.map(([channel, share]) => ({ channel, label: `测试${channel}${k}`, value: { value: share, unit: 'ratio', unitCode: 'ratio' } })),
        })));
    },
    breakers: searchBreakers(), extraUsage: usageParts,
});

readMatrix({
    command: 'talent-search', label: '--part keywords', argv: ['--part', 'keywords'], mod: talentSearch, path: talentSearch.PATHS.keywords,
    picker: CORE_PICKER, pickerLabel: '罗盘合作达人搜索分析',
    expectedQuery: () => WINDOW_QUERY, answer: keywordsAnswer, rawOf: (a) => ({ keywords: a }),
    emptyAnswer: () => base([]), expectEmpty: (res) => assert.deepEqual(res.keywords, []),
    expectResult: (res) => {
        assert.deepEqual(Object.keys(res).filter((k) => !['site', 'command', 'transport'].includes(k)), ['window', 'keywords']);
        expectWindow(res);
        assert.deepEqual(res.keywords, [
            { label: '测试词一', tip: null, value: { value: 0.25, unit: 'ratio', unitCode: 'ratio' } },
            { label: '测试词二', tip: '说明二', value: { value: 0.125, unit: 'ratio', unitCode: 'ratio' } },
        ]);
    },
    breakers: {
        'BaseResp missing': (a) => { delete a.BaseResp; },
        'data an object': (a) => { a.data = {}; },
        'a card that is a string': (a) => { a.data[0] = 'x'; },
        'index_display missing': at(0, (c) => { delete c.index_display; }),
        'hover_tip missing': at(0, (c) => { delete c.hover_tip; }),
        'value missing': at(0, (c) => { delete c.value; }),
        'value without a unit': at(0, (c) => { delete c.value.unit; }),
        'value in text': at(0, (c) => { c.value.value = '0.25'; }),
    },
    extraUsage: usageParts,
});

// ---- the sections together -----------------------------------------------------------------------------------------------------

const together = [
    { command: 'talent-overview', mod: talentOverview, second: 'top', secondKey: 'top', answers: () => ({ cards: cardsAnswer(OVERVIEW_CARDS)(), top: topAnswer('price')() }) },
    { command: 'talent-audience', mod: talentAudience, second: 'top', secondKey: 'top', answers: () => ({ cards: cardsAnswer(AUDIENCE_CARDS)(), top: topAnswer('number')() }) },
    { command: 'talent-search', mod: talentSearch, second: 'keywords', secondKey: 'keywords', answers: () => ({ cards: searchAnswer(), keywords: keywordsAnswer() }) },
];

for (const cfg of together) {
    const byPath = (answers) => ({ [cfg.mod.PATHS.cards]: answers.cards, [cfg.mod.PATHS[cfg.second]]: answers[cfg.second] });

    test(`${cfg.command}: without --part the two requests are made in order over one transport, each with the page's one header, and both parts are in the result; --raw returns the two answers by part`, async () => {
        const answers = cfg.answers();
        const map = byPath(answers);
        const fake = fakeTransport((req) => map[new URL(req.url).pathname], { picker: true });
        const r = await run(['compass', cfg.command], fake, COMMANDS);
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(pathsOf(fake.order), [RANGE, cfg.mod.PATHS.cards, cfg.mod.PATHS[cfg.second]], 'the page\'s date configuration once and first, then the two parts');
        assertConfigRequest(fake.order[0], CORE_PICKER);
        assert.deepEqual(fake.sent.map((q) => new URL(q.url).pathname), [cfg.mod.PATHS.cards, cfg.mod.PATHS[cfg.second]]);
        assert.deepEqual(fake.sent.map((q) => q.method), ['GET', 'GET']);
        assert.deepEqual(fake.sent.map((q) => q.body), [null, null]);
        assert.deepEqual(fake.sent.map((q) => q.headers), [CONV, CONV], 'Agw-Js-Conv: str alone (no x-e2e-platform), as the captured requests carry it');
        assert.deepEqual(fake.sent.map((q) => query(q).end_date), ['2026/09/28 00:00:00', '2026/09/28 00:00:00']);
        assert.deepEqual(fake.sent.map((q) => Object.hasOwn(query(q), 'begin_date')), [false, false], 'end_date only: the page sends no begin_date');
        assert.deepEqual(Object.keys(r.json()).filter((k) => !['site', 'command', 'transport'].includes(k)), ['window', 'cards', cfg.secondKey]);
        assert.equal(fake.box.made, 1, 'one transport for the two requests');
        const raw = await run(['compass', cfg.command, '--raw'], fakeTransport((req) => map[new URL(req.url).pathname], { picker: true }), COMMANDS);
        assert.deepEqual(raw.json().response, { cards: answers.cards, [cfg.secondKey]: answers[cfg.second] });
    });

    test(`${cfg.command}: a part that breaks stops the run and prints nothing; a login answer is 77 and the second request is not sent`, async () => {
        const answers = cfg.answers();
        const broken = { ...byPath(answers), [cfg.mod.PATHS[cfg.second]]: { ...answers[cfg.second], data: 'x' } };
        const fake = fakeTransport((req) => broken[new URL(req.url).pathname], { picker: true });
        const r = await run(['compass', cfg.command], fake, COMMANDS);
        assert.equal(r.code, 1);
        assert.match(r.err, /SCHEMA_MISMATCH/);
        assert.equal(r.out, '');
        assert.equal(fake.sent.length, 2);
        const first = fakeTransport(() => ({ st: 10008, msg: '账号未登录' }), { picker: true });
        const login = await run(['compass', cfg.command], first, COMMANDS);
        assert.equal(login.code, 77);
        assert.equal(first.sent.length, 1);
    });

    test(`${cfg.command}: help is a read command's; it says what the window is, what was not verified and offers no selection`, () => {
        const h = cfg.mod.help;
        assert.match(h.split('\n')[0], new RegExp(`^dy compass ${cfg.command} — .* \\(read only\\)$`));
        assert.match(h, /date_type 21/);
        assert.match(h, /Not verified/);
        assert.match(h, /--part <p>/);
        assert.doesNotMatch(h, /--execute/);
        for (const o of ['execute', 'index-name', 'channel-type', 'content-type', 'window', 'date', 'begin-date', 'end-date']) assert.equal(Object.hasOwn(cfg.mod.options, o), false, `no --${o}`);
    });
}

// ---- talent-list ------------------------------------------------------------------------------------------------------------------------

const HEADS = [['author', 'zz', undefined], ['pay_product_nums', 'aa', undefined], ['pay_gmv', 'bb', -1], ['pay_user_nums', 'cc', undefined], ['pay_combo_nums', 'dd', undefined],
    ['purchase_ucnt', 'ee', undefined], ['refund_success_gmv', 'ff', undefined], ['operation', 'gg', undefined]];
const GMV = ['¥12,345.60', '¥7.05', '¥9', '¥1,000,000.00', '¥0.50'];
const REFUND = ['¥1,234.50', '¥0', '¥3.10', '¥12.34', '¥99'];
const USERS = ['1,204', '12', '7', '345', '1'];
const listRow = (i) => ({
    author_id: String(5000000000001 + i), avatar: `https://example.invalid/a${i}.png`, aweme_id: `test_id_${i}`, nickname: `测试达人${i + 1}`, operation: '查看',
    pay_combo_nums: String(10 + i), pay_gmv: GMV[i], pay_product_nums: String(3 + i), pay_user_nums: USERS[i], purchase_ucnt: String(100 + i * 7), rec_self_support: 'false', refund_success_gmv: REFUND[i],
});
const listAnswer = (rows, total = rows.length, page = 1) => ({
    st: 0, msg: '',
    data: {
        data_head: HEADS.map(([n, d, sorted]) => ({ index_display: `头${d}`, index_name: n, ...(sorted === undefined ? {} : { sorted }) })),
        data_result: rows,
        index_groups: [{ group_display: '测试组', group_name: 'trade_index', list: [{ index_display: '测试列', index_name: 'pay_gmv' }] }],
        index_selected: ['pay_gmv', 'pay_user_nums', 'pay_combo_nums', 'purchase_ucnt', 'refund_success_gmv'],
        page_result: { page_no: page, page_size: 10, total },
    },
});
const listRows = (a) => a.data.data_result;

listMatrix({
    command: 'talent-list', mod: talentList, path: talentList.PATH, pageSize: 10, window: 'last7', plainRows: true,
    picker: LIST_PICKER, pickerLabel: '罗盘合作达人列表',
    listHolder: (a) => a.data, listKey: 'data_result', totalHolder: (a, parent) => (parent ? a.data : a.data.page_result),
    expectedQuery: (page, size) => ({ is_asc: 'false', page_no: String(page), page_size: String(size), ...WINDOW_QUERY, index_selected: '' }),
    row: listRow, answer: (rows, total, page) => listAnswer(rows, total, page),
    expectRows: (rows) => {
        assert.equal(rows.length, 2);
        assert.deepEqual(rows[0], {
            authorId: '5000000000001', awemeId: 'test_id_0', name: '测试达人1', recSelfSupport: false,
            metrics: {
                pay_product_nums: { text: '3', value: 3, unit: 'count' }, pay_gmv: { text: '¥12,345.60', value: 1234560, unit: 'fen' }, pay_user_nums: { text: '1,204', value: 1204, unit: 'count' },
                pay_combo_nums: { text: '10', value: 10, unit: 'count' }, purchase_ucnt: { text: '100', value: 100, unit: 'count' }, refund_success_gmv: { text: '¥1,234.50', value: 123450, unit: 'fen' },
            },
        });
        assert.deepEqual(rows[1].metrics.pay_gmv, { text: '¥7.05', value: 705, unit: 'fen' });
        assert.deepEqual(rows[1].metrics.refund_success_gmv, { text: '¥0', value: 0, unit: 'fen' });
        assert.deepEqual(rows[1].metrics.pay_user_nums, { text: '12', value: 12, unit: 'count' });
        assert.deepEqual(Object.keys(rows[0]), ['authorId', 'awemeId', 'name', 'recSelfSupport', 'metrics'], 'no avatar, no operation label');
    },
    breakers: {
        'data_head missing': (a) => { delete a.data.data_head; },
        'data_head an object': (a) => { a.data.data_head = {}; },
        'a head that is a string': (a) => { a.data.data_head[0] = 'x'; },
        'a head without index_name': (a) => { delete a.data.data_head[1].index_name; },
        'a head whose index_name is empty': (a) => { a.data.data_head[1].index_name = ''; },
        'a head without index_display': (a) => { delete a.data.data_head[1].index_display; },
        'a head sorted in text': (a) => { a.data.data_head[2].sorted = '-1'; },
        'a column listed twice': (a) => { a.data.data_head[3].index_name = a.data.data_head[1].index_name; },
        'author_id missing': (a) => { delete listRows(a)[0].author_id; },
        'author_id not digits': (a) => { listRows(a)[0].author_id = 'abc'; },
        'author_id a number above 2^53': (a) => { listRows(a)[0].author_id = 5000000000000000001; },
        'aweme_id missing': (a) => { delete listRows(a)[0].aweme_id; },
        'nickname missing': (a) => { delete listRows(a)[0].nickname; },
        'rec_self_support missing': (a) => { delete listRows(a)[0].rec_self_support; },
        'rec_self_support a boolean': (a) => { listRows(a)[0].rec_self_support = false; },
        'rec_self_support another text': (a) => { listRows(a)[0].rec_self_support = 'maybe'; },
        'a metric the head lists but the row lacks': (a) => { delete listRows(a)[0].pay_gmv; },
        'a metric that is a number': (a) => { listRows(a)[1].pay_user_nums = 12; },
        'a metric that is null': (a) => { listRows(a)[1].purchase_ucnt = null; },
    },
});

test('talent-list: the request carries the page\'s one header, and the result names the columns (the sorted one marked) and the window', async () => {
    const fake = fakeTransport(() => listAnswer([listRow(0), listRow(1)]), { picker: true });
    const r = await run(['compass', 'talent-list'], fake, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map((q) => q.headers), [CONV]);
    assert.deepEqual(r.json().window, WINDOW);
    assert.deepEqual(r.json().columns, HEADS.map(([indicator, d, sorted]) => ({ indicator, label: `头${d}`, sorted: sorted ?? null })));
    assert.equal(r.json().rows.length, 2);
});

test('talent-list: a figure in a format the code does not know keeps its text and has no value (never a guess); true / false text becomes a boolean', async () => {
    const rows = [listRow(0), listRow(1)];
    rows[0].pay_gmv = '1.2万';
    rows[0].pay_user_nums = '-';
    rows[0].rec_self_support = 'true';
    rows[1].refund_success_gmv = '¥1.234';
    const r = await run(['compass', 'talent-list'], fakeTransport(() => listAnswer(rows), { picker: true }), COMMANDS);
    assert.equal(r.code, 0, r.err);
    const [a, b] = r.json().rows;
    assert.deepEqual(a.metrics.pay_gmv, { text: '1.2万', value: null, unit: null });
    assert.deepEqual(a.metrics.pay_user_nums, { text: '-', value: null, unit: null });
    assert.equal(a.recSelfSupport, true);
    assert.deepEqual(b.metrics.refund_success_gmv, { text: '¥1.234', value: null, unit: null });
    assert.deepEqual(b.metrics.pay_gmv, { text: '¥7.05', value: 705, unit: 'fen' });
});

test('talent-list: formatted() reads exactly two patterns — money in yuan with two decimals at most, and plain or comma-grouped digits', () => {
    const f = (s) => talentList.formatted(s, 'x');
    assert.deepEqual(f('¥9'), { text: '¥9', value: 900, unit: 'fen' });
    assert.deepEqual(f('¥0.50'), { text: '¥0.50', value: 50, unit: 'fen' });
    assert.deepEqual(f('¥0.5'), { text: '¥0.5', value: 50, unit: 'fen' });
    assert.deepEqual(f('¥12,345.60'), { text: '¥12,345.60', value: 1234560, unit: 'fen' });
    assert.deepEqual(f('¥1,000,000.00'), { text: '¥1,000,000.00', value: 100000000, unit: 'fen' });
    assert.deepEqual(f('¥12345'), { text: '¥12345', value: 1234500, unit: 'fen' });
    assert.deepEqual(f('0'), { text: '0', value: 0, unit: 'count' });
    assert.deepEqual(f('1,204'), { text: '1,204', value: 1204, unit: 'count' });
    assert.deepEqual(f('345'), { text: '345', value: 345, unit: 'count' });
    for (const s of ['', '-', '1.2万', '¥1.234', '¥,123', '¥1,23', '1,23', '12,3456', '¥', '-¥5.00', '¥5.00元', '5%', ' 5', '5 ', '１２', '¥99999999999999999999', '99999999999999999999']) {
        assert.deepEqual(f(s), { text: s, value: null, unit: null }, JSON.stringify(s));
    }
    assert.throws(() => f(5), /SCHEMA_MISMATCH|not a text/);
    assert.throws(() => f(null), /SCHEMA_MISMATCH|not a text/);
});

test('talent-list: a column the head lists but a row lacks is named in the refusal', async () => {
    const rows = [listRow(0), listRow(1)];
    delete rows[1].pay_gmv;
    const r = await run(['compass', 'talent-list'], fakeTransport(() => listAnswer(rows), { picker: true }), COMMANDS);
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH.*row 1 has no "pay_gmv" text although the head lists it/);
    assert.equal(r.out, '');
});

test('talent-list: no personal or outward data — the projection carries no avatar, no operation label and no delivery field, and the command sends only the list GET', async () => {
    const fake = fakeTransport(() => listAnswer([listRow(0)]), { picker: true });
    const r = await run(['compass', 'talent-list'], fake, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.equal(JSON.stringify(r.json().rows).includes('example.invalid'), false);
    assert.equal(fake.sent.length, 1, 'the list GET is the only request of the command itself (the date configuration is the stand-in\'s)');
    assert.equal(new URL(fake.sent[0].url).pathname, talentList.PATH);
    assert.doesNotMatch(talentList.help, /--execute/);
});

// ---- the commands read their page's date picker first ---------------------------------------------------------------------------------------
// The 合作达人 data page (/shop/talent-core-analysis) asks GET data_range_v2 with data_type shop_author_cooperate and that path before any of its three sections (capture talent-core.json: the
// configuration at record 67, the sections' requests at 76 … 85), and every section takes date_type and end_date from what that picker gave (the page code, shop_talent_analysis_core.7cba5c97.js).
// The list page (/shop/talent-list) does the same with shop_author_cooperate_list (talent-list.json: record 62, the list at 74). At 02:38 on 2026-10-10 talent-overview, talent-search and
// talent-audience, which sent the 7 days ending "yesterday" by the clock, were accepted (exit 0) and talent-list was refused: st 621000601 「参数校验失败」.

/** The labels "MM/DD" of the 7 days ending at `end` (YYYY-MM-DD). */
const sevenDaysTo = (end) => Array.from({ length: 7 }, (_, i) => addDays(end, i - 6)).map((d) => `${d.slice(5, 7)}/${d.slice(8, 10)}`);
/** The day a request's end_date names, as YYYY-MM-DD. */
const endOf = (req) => new URL(req.url).searchParams.get('end_date').slice(0, 10).replace(/\//g, '-');
const BASE_URL = 'https://compass.jinritemai.com/compass_api/shop/author/cooperate';
const IDX = (name) => `index_name=${name}&channel_type=live&content_type=author`;

// What each command sent with the test clock BEFORE it read the configuration (printed from the parent commit): the usual case must still send exactly this.
const TALENT_COMMANDS = [
    {
        command: 'talent-overview', mod: talentOverview, label: '罗盘合作达人数据概览', parts: ['cards', 'top'],
        urlsBefore: [
            `${BASE_URL}/data_overview/card_list?date_type=21&end_date=2026%2F09%2F28+00%3A00%3A00`,
            `${BASE_URL}/data_overview/top_list?date_type=21&end_date=2026%2F09%2F28+00%3A00%3A00&${IDX('coop_author_pay_amt')}`,
        ],
        answers: (end) => ({ cards: base(OVERVIEW_CARDS.map((spec) => cardOf(spec, sevenDaysTo(end)))), top: topAnswer('price')() }),
        cardsOf: (r) => r.cards,
    },
    {
        command: 'talent-audience', mod: talentAudience, label: '罗盘合作达人用户分析', parts: ['cards', 'top'],
        urlsBefore: [
            `${BASE_URL}/user_analysis/card_list?date_type=21&end_date=2026%2F09%2F28+00%3A00%3A00`,
            `${BASE_URL}/user_analysis/top_list?date_type=21&end_date=2026%2F09%2F28+00%3A00%3A00&${IDX('author_potential_ucnt')}`,
        ],
        answers: (end) => ({ cards: base(AUDIENCE_CARDS.map((spec) => cardOf(spec, sevenDaysTo(end)))), top: topAnswer('number')() }),
        cardsOf: (r) => r.cards,
    },
    {
        command: 'talent-search', mod: talentSearch, label: '罗盘合作达人搜索分析', parts: ['cards', 'keywords'],
        urlsBefore: [
            `${BASE_URL}/search_analysis/card_list?date_type=21&end_date=2026%2F09%2F28+00%3A00%3A00`,
            `${BASE_URL}/search_analysis/top_keyword?date_type=21&end_date=2026%2F09%2F28+00%3A00%3A00`,
        ],
        answers: () => ({ cards: searchAnswer(), keywords: keywordsAnswer() }),
    },
];

for (const c of TALENT_COMMANDS) {
    const paths = c.parts.map((p) => c.mod.PATHS[p]);
    /** The stand-in's answers by endpoint, built for the window the request carries (the series of the cards are the 7 days ending at its end_date). */
    const handler = (req) => {
        const answers = c.answers(endOf(req));
        return Object.fromEntries(c.parts.map((p, i) => [paths[i], answers[p]]))[new URL(req.url).pathname];
    };
    const early = () => fakeTransport(handler, { picker: { config: pickerConfig({ latest: LATEST_EARLY }) } });

    test(`${c.command}: the first request is the page's date configuration (${CORE_PICKER.biz}, ${CORE_PICKER.path}); the parts follow with the dates the configuration gives - a last day with data two days before today, no request carries yesterday - and the result and ONE note say so`, async () => {
        const fake = early();
        const r = await run(['compass', c.command], fake, COMMANDS);
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(pathsOf(fake.order), [RANGE, ...paths], 'the configuration alone first, then the parts in the page\'s order');
        assertConfigRequest(fake.order[0], CORE_PICKER);
        assert.deepEqual(c.mod.PICKER, CORE_PICKER);
        for (const req of fake.sent) {
            assert.deepEqual([query(req).date_type, query(req).end_date], ['21', '2026/09/27 00:00:00']);
            assert.equal(Object.hasOwn(query(req), 'begin_date'), false, 'end_date only: the page sends no begin_date');
        }
        assert.doesNotMatch(fake.sent.map((x) => x.url).join('\n'), /2026%2F09%2F28/, 'yesterday (2026-09-28) is not asked for');
        assert.deepEqual(r.json().window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-21', end: '2026-09-27', latestDate: '2026-09-27', endsYesterday: false, from: 'data_range_map 21' });
        assert.equal(r.err, `[WINDOW_NOT_YESTERDAY] ${c.label}: the platform has data up to 2026-09-27; the 近7天 window is 2026-09-21 … 2026-09-27 — yesterday's data (2026-09-28) is not ready yet\n`);
        if (c.cardsOf) assert.deepEqual(c.cardsOf(r.json())[0].trend.map((p) => p.label), sevenDaysTo('2026-09-27'), 'the series are the 7 days ending at the picker\'s last day');
    });

    test(`${c.command}: with a last day with data of yesterday every request is byte-for-byte the one sent before the configuration was read - the same URLs, the page's one header - and the run is silent`, async () => {
        const fake = fakeTransport(handler, { picker: true });
        const r = await run(['compass', c.command], fake, COMMANDS);
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(pathsOf(fake.order), [RANGE, ...paths]);
        assert.deepEqual(fake.sent.map((x) => x.url), c.urlsBefore);
        for (const x of fake.sent) { assert.equal(x.method, 'GET'); assert.equal(x.body, null); assert.deepEqual(x.headers, CONV); }
        assert.deepEqual(r.json().window, WINDOW);
        assert.equal(r.err, '');
        // the picker's own rule when the configuration has no entry for 近7天: the 7 days ending the last day with data - the same window
        const bare = fakeTransport(handler, { picker: { config: pickerConfig({ without: [21] }) } });
        const b = await run(['compass', c.command], bare, COMMANDS);
        assert.equal(b.code, 0, b.err);
        assert.deepEqual(bare.sent.map((x) => x.url), c.urlsBefore);
        assert.equal(b.json().window.from, 'max_date − 6 days');
    });

    test(`${c.command}: a configuration that cannot be read ends the run with its own error before any part is asked - nothing falls back to yesterday, nothing is sent twice`, async () => {
        for (const [what, f] of Object.entries(configFailures(c.label, { otherShape: Object.values(c.answers('2026-09-28'))[0] }))) {
            for (const argv of [[], ['--part', c.parts[1]]]) {
                const fake = fakeTransport(() => { throw new Error('must not send'); }, { picker: { config: f.config, status: f.status ?? 200 } });
                const r = await run(['compass', c.command, ...argv], fake, COMMANDS);
                assert.equal(r.code, f.code, `${what} ${argv.join(' ')}: ${r.err}`);
                assert.match(r.err, f.error, what);
                assert.equal(r.out, '', `${what}: nothing is printed as a result`);
                assert.deepEqual(pathsOf(fake.order), [RANGE], `${what}: the configuration was asked once and nothing after it`);
                assert.equal(fake.sent.length, 0, what);
                assert.doesNotMatch(r.err, /WINDOW_NOT_YESTERDAY/, what);
            }
        }
    });

    test(`${c.command}: --raw and --part change nothing about the window - the configuration is read once, whatever the parts`, async () => {
        const raw = early();
        const w = await run(['compass', c.command, '--raw'], raw, COMMANDS);
        assert.equal(w.code, 0, w.err);
        assert.deepEqual(pathsOf(raw.order), [RANGE, ...paths]);
        assert.deepEqual(Object.keys(w.json().response), c.parts);
        assert.deepEqual([w.json().window.end, w.json().window.endsYesterday], ['2026-09-27', false]);
        for (const [i, part] of c.parts.entries()) {
            const one = early();
            const o = await run(['compass', c.command, '--part', part], one, COMMANDS);
            assert.equal(o.code, 0, o.err);
            assert.deepEqual(pathsOf(one.order), [RANGE, paths[i]], `--part ${part}: one configuration read, then that part`);
            assert.equal(query(one.sent[0]).end_date, '2026/09/27 00:00:00');
            assert.equal(o.err.split('\n').filter(Boolean).length, 1, 'and one note');
        }
        // a usage error is raised before the transport exists: not even the configuration is read
        const none = fakeTransport(() => { throw new Error('must not send'); }, { picker: true });
        assert.equal((await run(['compass', c.command, '--part', 'other'], none, COMMANDS)).code, 2);
        assert.deepEqual([none.order.length, none.box.made], [0, 0]);
    });

    test(`${c.command} over HTTP: the configuration is read first through fetch in the picker's form, then the parts with its window; a wall on the configuration ends the run after that one request`, async () => {
        const file = sessionAt(['compass']);
        const extra = { commands: COMMANDS, now: NOW };
        const fetchEarly = fakeFetch(withPickerFetch(({ url }) => {
            const answers = c.answers(url.searchParams.get('end_date').slice(0, 10).replace(/\//g, '-'));
            return Object.fromEntries(c.parts.map((p, i) => [paths[i], answers[p]]))[url.pathname];
        }, () => pickerConfig({ latest: LATEST_EARLY })));
        const r = await runHttpMain(['compass', c.command, '--transport', 'http', '--session-file', file], { fetch: fetchEarly, extra });
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(fetchEarly.calls.map((x) => new URL(x.url).pathname), [RANGE, ...paths]);
        const [first, ...rest] = fetchEarly.calls;
        assert.equal(first.method, 'GET');
        assert.deepEqual([...new URL(first.url).searchParams], [['data_type', CORE_PICKER.biz], ['path', CORE_PICKER.path]]);
        assert.equal(Object.fromEntries(Object.entries(first.headers).map(([k, v]) => [k.toLowerCase(), v]))['agw-js-conv'], 'str');
        assert.deepEqual(rest.map((x) => new URL(x.url).searchParams.get('end_date')), paths.map(() => '2026/09/27 00:00:00'));
        assert.equal(r.json().window.endsYesterday, false);
        assert.equal(r.json().transport.kind, 'http');
        assert.equal(r.json().transport.platformRequests, paths.length + 1, 'the configuration read is one request more than the parts alone');
        assert.match(r.err, /\[WINDOW_NOT_YESTERDAY\]/);
        const wall = fakeFetch(withPickerFetch(() => { throw new Error('must not send'); }, () => new Response(JSON.stringify({ st: 1, msg: 'too many requests' }), { status: 429, headers: { 'content-type': 'application/json' } })));
        const w = await runHttpMain(['compass', c.command, '--transport', 'http', '--session-file', file], { fetch: wall, extra });
        assert.equal(w.code, 76, w.err);
        assert.equal(wall.calls.length, 1, 'a wall on the configuration: nothing is asked after it, nothing is retried');
        const emptyPart = fakeFetch(withPickerFetch(() => new Response('', { status: 200 })));
        const e = await runHttpMain(['compass', c.command, '--transport', 'http', '--session-file', file], { fetch: emptyPart, extra });
        assert.equal(e.code, 1);
        assert.match(e.err, /SCHEMA_MISMATCH.*the answer is not JSON \(HTTP 200, 0 bytes\)/);
        assert.equal(dataCalls(emptyPart).length, 1, 'the configuration, then the first part: no retry');
    });
}

test('talent-overview: the cards\' series are the 7 days ending at the picker\'s last day - whatever the configuration\'s range for 近7天 starts at (the request carries date_type 21 and end_date only, the platform counts the days)', async () => {
    // a configuration whose entry for 近7天 spans 10 days: the picker's window is those 10 days, the request is what the page would send (date_type 21, end_date), the answer is the platform's 7 days
    const config = pickerConfig({ own: { 21: { from: '2026-09-19', to: '2026-09-28' } } });
    const fake = fakeTransport((req) => cardsAnswer(OVERVIEW_CARDS)(req), { picker: { config } });
    const r = await run(['compass', 'talent-overview', '--part', 'cards'], fake, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.equal(query(fake.sent[0]).end_date, '2026/09/28 00:00:00');
    assert.deepEqual([r.json().window.begin, r.json().window.end, r.json().window.from], ['2026-09-19', '2026-09-28', 'data_range_map 21']);
    assert.deepEqual(r.json().cards.map((c) => c.trend.length), [7, 7, 7, 7]);
});

// ---- talent-list ----------------------------------------------------------------------------------------------------------------------------

const LIST_URL_BEFORE = 'https://compass.jinritemai.com/compass_api/shop/author/cooperate/list?is_asc=false&page_no=1&page_size=10&date_type=21&end_date=2026%2F09%2F28+00%3A00%3A00&index_selected=';
const listOk = () => listAnswer([listRow(0), listRow(1)]);

test('talent-list: the first request is the page\'s date configuration (shop_author_cooperate_list, /shop/talent-list); the list is asked second with the dates the configuration gives - a last day with data two days before today, no request carries yesterday - and the result and ONE note say so', async () => {
    const fake = fakeTransport(listOk, { picker: { config: pickerConfig({ latest: LATEST_EARLY }) } });
    const r = await run(['compass', 'talent-list'], fake, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(fake.order), [RANGE, talentList.PATH], 'the configuration alone first, then page 1');
    assertConfigRequest(fake.order[0], LIST_PICKER);
    assert.deepEqual(talentList.PICKER, LIST_PICKER);
    assert.deepEqual([query(fake.sent[0]).date_type, query(fake.sent[0]).end_date], ['21', '2026/09/27 00:00:00']);
    assert.equal(Object.hasOwn(query(fake.sent[0]), 'begin_date'), false, 'end_date only: the page sends no begin_date');
    assert.doesNotMatch(fake.sent[0].url, /2026%2F09%2F28/, 'yesterday (2026-09-28) is not asked for');
    assert.deepEqual(r.json().window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-21', end: '2026-09-27', latestDate: '2026-09-27', endsYesterday: false, from: 'data_range_map 21' });
    assert.equal(r.err, '[WINDOW_NOT_YESTERDAY] 罗盘合作达人列表: the platform has data up to 2026-09-27; the 近7天 window is 2026-09-21 … 2026-09-27 — yesterday\'s data (2026-09-28) is not ready yet\n');
});

test('talent-list: with a last day with data of yesterday page 1 is byte-for-byte the request sent before the configuration was read, the result says the window ends yesterday, and the run is silent', async () => {
    const fake = fakeTransport(listOk, { picker: true });
    const r = await run(['compass', 'talent-list'], fake, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(fake.order), [RANGE, talentList.PATH]);
    assert.equal(fake.sent[0].url, LIST_URL_BEFORE);
    assert.equal(fake.sent[0].method, 'GET');
    assert.equal(fake.sent[0].body, null);
    assert.deepEqual(fake.sent[0].headers, CONV);
    assert.deepEqual(r.json().window, WINDOW);
    assert.equal(r.err, '');
    const bare = fakeTransport(listOk, { picker: { config: pickerConfig({ without: [21] }) } });
    const b = await run(['compass', 'talent-list'], bare, COMMANDS);
    assert.equal(bare.sent[0].url, LIST_URL_BEFORE, 'the picker\'s own rule without an entry for 近7天: the 7 days ending the last day with data - the same window');
    assert.equal(b.json().window.from, 'max_date − 6 days');
});

test('talent-list: a configuration that cannot be read ends the run with its own error before page 1 - nothing falls back to yesterday, nothing is sent twice', async () => {
    for (const [what, f] of Object.entries(configFailures('罗盘合作达人列表', { otherShape: listOk() }))) {
        const fake = fakeTransport(() => { throw new Error('must not send'); }, { picker: { config: f.config, status: f.status ?? 200 } });
        for (const argv of [[], ['--max-pages', '3']]) {
            const r = await run(['compass', 'talent-list', ...argv], fake, COMMANDS);
            assert.equal(r.code, f.code, `${what} ${argv.join(' ')}: ${r.err}`);
            assert.match(r.err, f.error, what);
            assert.equal(r.out, '', `${what}: nothing is printed as a result`);
        }
        assert.deepEqual(pathsOf(fake.order), [RANGE, RANGE], `${what}: one read of the configuration per run and nothing after it`);
        assert.equal(fake.sent.length, 0, what);
    }
});

test('talent-list: several pages read the configuration once, then page 1, then the rest - every page with the same window, one note; --raw keeps the rows', async () => {
    const pool = [0, 1, 2, 3, 4].map((i) => listRow(i));
    const fake = fakeTransport((req) => {
        const page = Number(query(req).page_no);
        return listAnswer(pool.slice((page - 1) * 2, page * 2), pool.length, page);
    }, { picker: { config: pickerConfig({ latest: LATEST_EARLY }) } });
    const r = await run(['compass', 'talent-list', '--page-size', '2', '--max-pages', '9'], fake, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(fake.order), [RANGE, talentList.PATH, talentList.PATH, talentList.PATH]);
    assert.deepEqual(fake.sent.map((x) => [query(x).page_no, query(x).end_date]), [['1', '2026/09/27 00:00:00'], ['2', '2026/09/27 00:00:00'], ['3', '2026/09/27 00:00:00']]);
    assert.deepEqual([r.json().returned, r.json().complete], [5, true]);
    assert.equal(r.err.split('\n').filter(Boolean).length, 1, 'one note, not one per page');
    const raw = fakeTransport(() => listAnswer([pool[0]]), { picker: { config: pickerConfig({ latest: LATEST_EARLY }) } });
    const w = await run(['compass', 'talent-list', '--raw'], raw, COMMANDS);
    assert.equal(w.code, 0, w.err);
    assert.deepEqual(w.json().rows, [pool[0]]);
    assert.equal(w.json().window.endsYesterday, false);
});

test('talent-list over HTTP: the configuration is read first through fetch in the picker\'s form, then the list with its window; a wall on the configuration ends the run after that one request', async () => {
    const file = sessionAt(['compass']);
    const extra = { commands: COMMANDS, now: NOW };
    const fetchEarly = fakeFetch(withPickerFetch(() => listOk(), () => pickerConfig({ latest: LATEST_EARLY })));
    const r = await runHttpMain(['compass', 'talent-list', '--transport', 'http', '--session-file', file], { fetch: fetchEarly, extra });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fetchEarly.calls.map((x) => new URL(x.url).pathname), [RANGE, talentList.PATH]);
    const [first, second] = fetchEarly.calls;
    assert.deepEqual([...new URL(first.url).searchParams], [['data_type', 'shop_author_cooperate_list'], ['path', '/shop/talent-list']]);
    assert.equal(Object.fromEntries(Object.entries(first.headers).map(([k, v]) => [k.toLowerCase(), v]))['agw-js-conv'], 'str');
    assert.equal(new URL(second.url).searchParams.get('end_date'), '2026/09/27 00:00:00');
    assert.equal(r.json().transport.kind, 'http');
    assert.equal(r.json().transport.platformRequests, 2, 'the configuration read is one request more than the list alone');
    const wall = fakeFetch(withPickerFetch(() => { throw new Error('must not send'); }, () => new Response(JSON.stringify({ st: 1, msg: 'too many requests' }), { status: 429, headers: { 'content-type': 'application/json' } })));
    const w = await runHttpMain(['compass', 'talent-list', '--transport', 'http', '--session-file', file], { fetch: wall, extra });
    assert.equal(w.code, 76, w.err);
    assert.equal(wall.calls.length, 1, 'nothing is asked after the wall, nothing is retried');
    const emptyList = fakeFetch(withPickerFetch(() => new Response('', { status: 200 })));
    const e = await runHttpMain(['compass', 'talent-list', '--transport', 'http', '--session-file', file], { fetch: emptyList, extra });
    assert.equal(e.code, 1);
    assert.match(e.err, /SCHEMA_MISMATCH.*罗盘合作达人列表 page 1: the answer is not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(dataCalls(emptyList).length, 1, 'the configuration, then one list request: no retry');
});
