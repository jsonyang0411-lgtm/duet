import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as mod from '../src/commands/compass/date-windows.mjs';
import { DATE_TYPES, PATH, configRequest, dateWindowsOf, pickerOf, quickWindowOf } from '../src/commands/compass/date-windows.mjs';
import { diagnosisWindow } from '../src/commands/compass/search-diagnosis.mjs';
import { SITES } from '../src/sites.mjs';
import { fakeTransport, query, readMatrix, run } from './compass-analysis-harness.mjs';

// 罗盘 date picker configuration (data_range_v2). Every date, id and name is made up; the shape is the one all 48 captured answers (in the 31 page captures of 2026-09-28)
// showed.

const cmds = { compass: { 'date-windows': mod } };
const go = (argv, fake) => run(['compass', 'date-windows', ...argv], fake, cmds);
const BJ = (d) => Date.parse(`${d}T00:00:00+08:00`) / 1000; // a Beijing day as epoch seconds
const answer = () => ({
    st: 0, msg: '',
    data: {
        activity_info: [
            { end_date: BJ('2026-06-20'), project_id: 4100001, project_name: '测试大促甲', start_date: BJ('2026-05-31') },
            { end_date: BJ('2026-09-28') + 86399, project_id: 4100002, project_name: '测试大促乙', start_date: BJ('2026-09-20') },
        ],
        common_use_type: [1, 20, 21, 23, 2],
        current_date: BJ('2026-09-29') + 36000,
        data_range_map: {
            2: { max_date: BJ('2026-09-28'), max_range: 1, min_date: BJ('2025-09-29') },
            21: { max_date: BJ('2026-09-28'), max_range: 7, min_date: BJ('2026-09-22') },
            999: { max_date: BJ('2026-09-28'), max_range: 31, min_date: BJ('2025-09-29') },
        },
        max_date: BJ('2026-09-28'),
        no_common_use_type: [3, 4, 21, 100, 999, 777],
    },
});
const BASE = ['--biz', 'shop_traffic_analysis', '--path', '/shop/traffic-analysis'];

readMatrix({
    command: 'date-windows', mod, path: PATH, argv: BASE,
    expectedQuery: () => ({ data_type: 'shop_traffic_analysis', path: '/shop/traffic-analysis' }),
    expectedHeaders: { 'Agw-Js-Conv': 'str' },
    answer,
    expectResult: (r) => {
        assert.deepEqual([r.biz, r.path], ['shop_traffic_analysis', '/shop/traffic-analysis']);
        assert.equal(r.latestDate, '2026-09-28');
        assert.equal(r.latestTimestamp, BJ('2026-09-28'));
        assert.equal(r.currentDate, BJ('2026-09-29') + 36000, 'passed on as the platform\'s number');
        assert.deepEqual(r.quickTypes, [
            { dateType: 1, code: 'realTime', name: '实时' }, { dateType: 20, code: 'yesterday', name: '近1天' }, { dateType: 21, code: 'seven', name: '近7天' },
            { dateType: 23, code: 'thirty', name: '近30天' }, { dateType: 2, code: 'date', name: '自然日' },
        ]);
        assert.deepEqual(r.moreTypes, [
            { dateType: 3, code: 'week', name: '自然周' }, { dateType: 4, code: 'month', name: '自然月' }, { dateType: 100, code: 'promotion', name: '大促' },
            { dateType: 999, code: 'custom', name: '自定义' }, { dateType: 777, code: null, name: null },
        ], 'a quick option is not repeated; an unknown type keeps its number');
        assert.deepEqual(r.ranges, [
            { dateType: 2, code: 'date', name: '自然日', from: '2025-09-29', to: '2026-09-28', maxRange: 1 },
            { dateType: 21, code: 'seven', name: '近7天', from: '2026-09-22', to: '2026-09-28', maxRange: 7 },
            { dateType: 999, code: 'custom', name: '自定义', from: '2025-09-29', to: '2026-09-28', maxRange: 31 },
        ]);
        assert.deepEqual(r.activities, [
            { id: '4100001', name: '测试大促甲', from: '2026-05-31', to: '2026-06-20' },
            { id: '4100002', name: '测试大促乙', from: '2026-09-20', to: '2026-09-28' },
        ]);
    },
    emptyAnswer: () => ({ st: 0, msg: '', data: { activity_info: [], common_use_type: [], current_date: 1, data_range_map: {}, max_date: BJ('2026-09-28'), no_common_use_type: [] } }),
    expectEmpty: (r) => { assert.deepEqual([r.quickTypes, r.moreTypes, r.ranges, r.activities], [[], [], [], []]); },
    breakers: {
        'activity_info missing': (a) => { delete a.data.activity_info; },
        'an activity without its id': (a) => { delete a.data.activity_info[0].project_id; },
        'an activity id as text': (a) => { a.data.activity_info[0].project_id = '4100001'; },
        'an activity id of 0': (a) => { a.data.activity_info[0].project_id = 0; },
        'an activity id above 2^53 (rounded at parse time)': (a) => { a.data.activity_info[0].project_id = 2 ** 60; },
        'an activity name missing': (a) => { delete a.data.activity_info[1].project_name; },
        'an activity start as text': (a) => { a.data.activity_info[1].start_date = '2026-09-20'; },
        'an activity end negative': (a) => { a.data.activity_info[1].end_date = -5; },
        'an activity that is null': (a) => { a.data.activity_info[0] = null; },
        'common_use_type missing': (a) => { delete a.data.common_use_type; },
        'a quick type as text': (a) => { a.data.common_use_type[1] = '20'; },
        'no_common_use_type an object': (a) => { a.data.no_common_use_type = {}; },
        'a more type fractional': (a) => { a.data.no_common_use_type[0] = 3.5; },
        'data_range_map missing': (a) => { delete a.data.data_range_map; },
        'data_range_map a list': (a) => { a.data.data_range_map = []; },
        'a map key that is not a date type': (a) => { a.data.data_range_map.seven = a.data.data_range_map[21]; },
        'a map key that only Number() reads as one (2e1)': (a) => { a.data.data_range_map['2e1'] = a.data.data_range_map[21]; },
        'a map key with a space': (a) => { a.data.data_range_map[' 21'] = a.data.data_range_map[21]; },
        'a map entry that is text': (a) => { a.data.data_range_map[21] = 'x'; },
        'a map entry without min_date': (a) => { delete a.data.data_range_map[21].min_date; },
        'a map entry max_date as text': (a) => { a.data.data_range_map[21].max_date = '1790000000'; },
        'a map entry without max_range': (a) => { delete a.data.data_range_map[21].max_range; },
        'a map entry max_range negative': (a) => { a.data.data_range_map[21].max_range = -1; },
        'max_date missing': (a) => { delete a.data.max_date; },
        'max_date as text': (a) => { a.data.max_date = '2026-09-28'; },
        'current_date missing': (a) => { delete a.data.current_date; },
        'current_date fractional': (a) => { a.data.current_date = 1.5; },
    },
});

test('date-windows: without --path the request carries data_type alone (as two captured requests did); --biz is required and both are checked before any transport', async () => {
    const fake = fakeTransport(answer);
    const r = await go(['--biz', 'video_rebuild'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(query(fake.sent[0]), { data_type: 'video_rebuild' });
    assert.equal(r.json().path, null);
    const keyed = fakeTransport(answer);
    await go(BASE, keyed);
    assert.deepEqual([...new URL(keyed.sent[0].url).searchParams.keys()], ['data_type', 'path'], 'the captured key order');
    const none = fakeTransport(() => { throw new Error('nothing may be sent'); });
    const missing = await go([], none);
    assert.equal(missing.code, 2);
    assert.match(missing.err, /--biz is required/);
    assert.deepEqual([none.sent.length, none.box.made], [0, 0]);
    assert.throws(() => pickerOf({ biz: 'ok_name', path: '/shop/x y' }), /--path must be a page path/);
    assert.deepEqual(pickerOf({ biz: 'ok_name' }), { biz: 'ok_name', path: null });
});

test('date-windows: a picker name or page path of another shape is a usage error before any transport exists', async () => {
    const fake = fakeTransport(() => { throw new Error('nothing may be sent'); });
    const bad = [
        [['--biz', 'Shop_Traffic'], /--biz must be/], [['--biz', 'shop traffic'], /--biz must be/], [['--biz', 'x'], /--biz must be/], [['--biz', 'a&b=c'], /--biz must be/],
        [['--biz', '9shop'], /--biz must be/], [['--biz', 'ok_name', '--path', 'shop/traffic-analysis'], /--path must be/], [['--biz', 'ok_name', '--path', '/shop/traffic-analysis?x=1'], /--path must be/],
        [['--biz', 'ok_name', '--path', '/shop/../x'], /--path must be/], [['--biz', 'ok_name', '--path', '/'], /--path must be/], [['--biz', 'ok_name', '--path', '//evil.example/x'], /--path must be/],
    ];
    for (const [argv, why] of bad) {
        const r = await go(argv, fake);
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, why, argv.join(' '));
    }
    assert.deepEqual([fake.sent.length, fake.box.made], [0, 0]);
});

test('date-windows: the page\'s date type names, and a date type outside them, are what the reader gives; an epoch second becomes the Beijing day', () => {
    assert.deepEqual(DATE_TYPES[21], ['seven', '近7天']);
    assert.deepEqual(DATE_TYPES[24], ['ninety', '近90天'], 'the picker builds "近" + 90 + "天"');
    assert.deepEqual(DATE_TYPES[28], ['fifteen', '近15天']);
    assert.deepEqual(DATE_TYPES[25], ['weekPeriod', null], 'no Chinese label in the page code');
    const a = answer();
    a.data.max_date = Date.parse('2026-09-28T16:30:00Z') / 1000; // 00:30 on the 29th in Beijing
    assert.equal(dateWindowsOf(a).latestDate, '2026-09-29');
    a.data.data_range_map = { 5: { max_date: 0, max_range: 0, min_date: 0 } };
    assert.deepEqual(dateWindowsOf(a).ranges, [{ dateType: 5, code: 'year', name: '自然年', from: '1970-01-01', to: '1970-01-01', maxRange: 0 }]);
});

test('date-windows: help names the request, both options, the page\'s reading of the answer and what was not verified', () => {
    assert.match(mod.help, /data_range_v2\?data_type=<biz>\[&path=<path>\]/);
    assert.match(mod.help, /--biz <name>/);
    assert.match(mod.help, /--path <path>/);
    assert.match(mod.help, /activity_id with date_type 100/);
    assert.match(mod.help, /a 0 is shown as 1970-01-01 — for 近1天 \/ 近7天 \/ 近30天 the picker then takes the 1 \/ 7 \/ 30 days ending latestDate/);
    assert.match(mod.help, /Not verified: .*the HTTP form of pickers other than shop_product_list \(that one answered over HTTP once, 2026-10-10, without the page signature\)/);
});

// ---- the picker's request and its quick windows, which other commands read the configuration for (product-list) -------------------------------------------------------------

test('configRequest: the picker\'s request — GET data_range_v2, data_type then path, the one header Agw-Js-Conv; the path left out when none is given', () => {
    const r = configRequest(SITES.compass, { biz: 'shop_product_list', path: '/shop/commodity/product-list' });
    assert.equal(r.method, 'GET');
    assert.equal(r.body, null);
    const url = new URL(r.url);
    assert.equal(url.origin + url.pathname, `https://compass.jinritemai.com${PATH}`);
    assert.deepEqual([...url.searchParams], [['data_type', 'shop_product_list'], ['path', '/shop/commodity/product-list']], 'the captured key order');
    assert.deepEqual(r.headers, [['Agw-Js-Conv', 'str']]);
    assert.deepEqual([...new URL(configRequest(SITES.compass, pickerOf({ biz: 'video_rebuild' })).url).searchParams], [['data_type', 'video_rebuild']]);
});

/** A configuration answer with the given last day, and entries { type: [min, max] } of the data_range_map (days, or 0). */
const config = (latest, entries = {}) => {
    const a = answer();
    a.data.max_date = typeof latest === 'number' ? latest : BJ(latest);
    a.data.data_range_map = Object.fromEntries(Object.entries(entries).map(([type, [min, max]]) => [type, { min_date: typeof min === 'number' ? min : BJ(min), max_date: typeof max === 'number' ? max : BJ(max), max_range: 31 }]));
    return a;
};

test('quickWindowOf: the picker\'s rule — the date type\'s own range when it sets both bounds, else the days ending max_date (the last day with data), else none', () => {
    // the entry of the type, both bounds set: that range, whatever max_date is
    assert.deepEqual(quickWindowOf(answer(), 21, 7), { begin: '2026-09-22', end: '2026-09-28', latestDate: '2026-09-28', from: 'data_range_map 21' });
    assert.deepEqual(quickWindowOf(config('2026-10-08', { 21: ['2026-10-01', '2026-10-05'] }), 21, 7), { begin: '2026-10-01', end: '2026-10-05', latestDate: '2026-10-08', from: 'data_range_map 21' },
        'latestDate is the configuration\'s, the window the entry\'s');
    // no entry for the type: the 1 / 7 / 30 days ending max_date — an entry of ANOTHER type changes nothing
    const noEntry = config('2026-10-08', { 21: ['2026-10-01', '2026-10-05'], 999: ['2025-10-09', '2026-10-08'] });
    assert.deepEqual(quickWindowOf(noEntry, 20, 1), { begin: '2026-10-08', end: '2026-10-08', latestDate: '2026-10-08', from: 'max_date' });
    assert.deepEqual(quickWindowOf(noEntry, 23, 30), { begin: '2026-09-09', end: '2026-10-08', latestDate: '2026-10-08', from: 'max_date − 29 days' });
    assert.deepEqual(quickWindowOf(config('2026-10-08'), 21, 7), { begin: '2026-10-02', end: '2026-10-08', latestDate: '2026-10-08', from: 'max_date − 6 days' });
    // an entry with a bound that is 0 is not set: the picker falls back (e.max_date && e.min_date)
    assert.deepEqual(quickWindowOf(config('2026-10-08', { 21: [0, '2026-10-05'] }), 21, 7), { begin: '2026-10-02', end: '2026-10-08', latestDate: '2026-10-08', from: 'max_date − 6 days' });
    assert.deepEqual(quickWindowOf(config('2026-10-08', { 21: ['2026-10-01', 0] }), 21, 7), { begin: '2026-10-02', end: '2026-10-08', latestDate: '2026-10-08', from: 'max_date − 6 days' });
    assert.deepEqual(quickWindowOf(config('2026-10-08', { 21: [0, 0] }), 21, 7).from, 'max_date − 6 days');
    // no max_date and no entry: the picker has no window, and the page asks for no list
    assert.equal(quickWindowOf(config(0), 21, 7), null);
    assert.equal(quickWindowOf(config(0, { 21: [0, '2026-10-05'] }), 21, 7), null);
    assert.deepEqual(quickWindowOf(config(0, { 21: ['2026-10-01', '2026-10-05'] }), 21, 7), { begin: '2026-10-01', end: '2026-10-05', latestDate: null, from: 'data_range_map 21' },
        'an entry is a window without max_date, and then there is no last day with data to name');
});

test('quickWindowOf: across a month, a year and a leap day; the Beijing day of the epoch second, whatever the hour', () => {
    const at = (latest, days) => { const w = quickWindowOf(config(latest), days === 1 ? 20 : days === 7 ? 21 : 23, days); return [w.begin, w.end]; };
    assert.deepEqual(at('2026-01-03', 7), ['2025-12-28', '2026-01-03']);
    assert.deepEqual(at('2026-01-03', 30), ['2025-12-05', '2026-01-03']);
    assert.deepEqual(at('2028-03-01', 7), ['2028-02-24', '2028-03-01'], 'a leap year has a 29th of February');
    assert.deepEqual(at('2026-03-01', 30), ['2026-01-31', '2026-03-01']);
    assert.deepEqual(at('2028-03-01', 1), ['2028-03-01', '2028-03-01']);
    // the last second of a Beijing day, and the first second of the next one (16:00:00 UTC)
    assert.equal(quickWindowOf(config(BJ('2026-10-08') + 86399), 21, 7).end, '2026-10-08');
    assert.equal(quickWindowOf(config(BJ('2026-10-08') + 86400), 21, 7).end, '2026-10-09');
});

test('quickWindowOf: an entry whose range ends before it starts is SCHEMA_MISMATCH, and the contract of the answer is date-windows\' own', () => {
    assert.throws(() => quickWindowOf(config('2026-10-08', { 21: ['2026-10-05', '2026-10-01'] }), 21, 7), (e) => e.code === 'SCHEMA_MISMATCH' && /data_range_map\.21: the range starts \(2026-10-05\) after it ends \(2026-10-01\)/.test(e.message));
    const broken = config('2026-10-08');
    delete broken.data.activity_info;
    assert.throws(() => quickWindowOf(broken, 21, 7), (e) => e.code === 'SCHEMA_MISMATCH' && /activity_info/.test(e.message), 'the same contract check, not a copy of it');
    const label = config('2026-10-08');
    delete label.data.data_range_map;
    assert.throws(() => quickWindowOf(label, 21, 7, '商品列表 date configuration'), (e) => e.code === 'SCHEMA_MISMATCH' && /^\[SCHEMA_MISMATCH\] 商品列表 date configuration: "data_range_map" is missing/.test(e.message), 'the caller\'s label leads the message');
});

test('quickWindowOf is the rule search-diagnosis reads for 近7天 (the picker\'s, one rule): the same window and the same words for where it came from', () => {
    const configs = [answer(), config('2026-10-08'), config('2026-10-08', { 21: ['2026-10-01', '2026-10-05'] }), config('2026-10-08', { 21: [0, '2026-10-05'] }), config('2026-10-08', { 21: ['2026-10-01', 0] }),
        config('2026-10-08', { 23: ['2026-09-01', '2026-10-05'] }), config(0), config(0, { 21: ['2026-10-01', '2026-10-05'] })];
    for (const c of configs) {
        const picked = quickWindowOf(c, 21, 7);
        const diagnosis = diagnosisWindow(c);
        if (picked === null) assert.equal(diagnosis, null);
        else assert.deepEqual([picked.begin, picked.end, picked.from], [diagnosis.begin, diagnosis.end, diagnosis.from]);
    }
});
