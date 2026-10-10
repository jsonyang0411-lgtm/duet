import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as crowdCompare from '../src/commands/compass/crowd-compare.mjs';
import { NOW, damaged, fakeTransport as harnessTransport, headerOf, query, readMatrix, run } from './compass-analysis-harness.mjs';
import { LATEST_EARLY, RANGE, pathsOf, pickerConfig } from './compass-picker-fixtures.mjs';

// 罗盘 人群对比 (crowd-compare): the shop's paying crowd by sex / age / province / consumption level. Every number and text is made up; the answer shape is the one the
// 2026-09-28 capture of store_crowd_compare showed. The clock is the harness's (2026-09-29 10:00 Beijing): the window is 2026-09-22 … 2026-09-28.

const COMMANDS = { compass: { 'crowd-compare': crowdCompare } };
const epoch = (d) => String(Date.parse(`${d}T00:00:00+08:00`) / 1000);
// `crowd-compare` reads its page's date picker first (src/commands/compass/picker-window.mjs): every fake here answers that read itself (the usual configuration, whose last day with data is yesterday
// of the harness clock; `{ picker: { config, status } }` gives another). The configuration's request does not reach fake.sent, which keeps the command's own request; fake.order lists every request.
const fakeTransport = (handler, opts = { picker: true }) => harnessTransport(handler, opts);
/** The window a request carries: begin_date / end_date are epoch seconds at 00:00 Beijing time (this endpoint's form), read back as Beijing days. */
const datesOfEpoch = (req) => {
    const q = new URL(req.url).searchParams;
    const day = (v) => (v === null ? null : new Date(Number(v) * 1000 + 8 * 3600e3).toISOString().slice(0, 10));
    return { begin: day(q.get('begin_date')), end: day(q.get('end_date')) };
};

let n = 0;
const item = (label, { name = '' } = {}) => { n += 1; return { display_name: name, horizontal: label, origin_value: 100 + n * 7, point_name: `PT${1000 + n}`, tgi: Number((80 + n * 1.3).toFixed(1)), vertical: Number((n / 40).toFixed(3)) }; };
const dist = (display, labels, extra = {}) => ({ data_result: labels.map((l, i) => item(l, i === 0 ? extra : {})), display, unit: 'ratio' });
const DATA = {
    age_dis: dist('年龄分布', ['甲龄', '乙龄', '丙龄']),
    consumer_dis: dist('消费层级', ['低档', '中档'], { name: '名称一' }),
    province_dis: dist('省份分布', ['省一', '省二', '省三', '省四']),
    sex_dis: dist('性别分布', ['男', '女']),
};
const answer = () => ({ st: 0, msg: '', data: JSON.parse(JSON.stringify(DATA)) });

const expectedQuery = () => ({
    crowd_scope: '2', compare_ids: '', date_type: '21', end_date: epoch('2026-09-28'), begin_date: epoch('2026-09-22'), is_activity: 'false', single: 'false',
});

const project = (d) => ({
    label: d.display, unit: 'ratio',
    items: d.data_result.map((r) => ({ label: r.horizontal, share: r.vertical, count: r.origin_value, tgi: r.tgi, point: r.point_name, name: r.display_name === '' ? null : r.display_name })),
});

readMatrix({
    command: 'crowd-compare', mod: crowdCompare, path: '/compass_api/shop/portrait/product_card_analysis/store_crowd_compare', expectedQuery, expectedHeaders: { 'x-e2e-platform': 'compass', 'Agw-Js-Conv': 'str' },
    picker: { biz: 'shop_competitor_analysis', path: '/shop/race-contrast' }, pickerLabel: '罗盘人群对比', datesOf: datesOfEpoch,
    answer,
    expectResult: (r) => {
        assert.deepEqual(r.window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-22', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'data_range_map 21' }, 'the window the picker gave');
        assert.deepEqual(r.crowdScope, { code: 2, name: '成交人群' });
        assert.deepEqual(r.sex, project(DATA.sex_dis));
        assert.deepEqual(r.age, project(DATA.age_dis));
        assert.deepEqual(r.province, project(DATA.province_dis));
        assert.deepEqual(r.consumer, project(DATA.consumer_dis));
        assert.equal(r.consumer.items[0].name, '名称一', 'a display_name that says something is kept');
        assert.equal(r.consumer.items[1].name, null, 'the empty display_name is null');
    },
    breakers: {
        'age_dis missing': (a) => { delete a.data.age_dis; },
        'sex_dis null': (a) => { a.data.sex_dis = null; },
        'province_dis a list': (a) => { a.data.province_dis = []; },
        'consumer_dis without data_result': (a) => { delete a.data.consumer_dis.data_result; },
        'data_result an object': (a) => { a.data.age_dis.data_result = {}; },
        'data_result null': (a) => { a.data.age_dis.data_result = null; },
        'an item that is null': (a) => { a.data.age_dis.data_result[0] = null; },
        'an item that is a string': (a) => { a.data.age_dis.data_result[0] = 'x'; },
        'an item without horizontal': (a) => { delete a.data.age_dis.data_result[0].horizontal; },
        'an item with an empty horizontal': (a) => { a.data.age_dis.data_result[0].horizontal = ''; },
        'an item without vertical': (a) => { delete a.data.age_dis.data_result[0].vertical; },
        'a share that is text': (a) => { a.data.age_dis.data_result[0].vertical = '0.2'; },
        'a share above 1': (a) => { a.data.age_dis.data_result[0].vertical = 1.5; },
        'a share below 0': (a) => { a.data.age_dis.data_result[0].vertical = -0.1; },
        'an item without origin_value': (a) => { delete a.data.age_dis.data_result[0].origin_value; },
        'an origin_value with a fraction': (a) => { a.data.age_dis.data_result[0].origin_value = 10.5; },
        'a negative origin_value': (a) => { a.data.age_dis.data_result[0].origin_value = -3; },
        'an origin_value above 2^53': (a) => { a.data.age_dis.data_result[0].origin_value = 9007199254740993; },
        'an item without tgi': (a) => { delete a.data.age_dis.data_result[0].tgi; },
        'a tgi that is text': (a) => { a.data.age_dis.data_result[0].tgi = 'high'; },
        'an item without point_name': (a) => { delete a.data.age_dis.data_result[0].point_name; },
        'an item without display_name': (a) => { delete a.data.age_dis.data_result[0].display_name; },
        'a display_name that is a number': (a) => { a.data.age_dis.data_result[0].display_name = 5; },
        'a distribution without display': (a) => { delete a.data.sex_dis.display; },
        'a distribution without unit': (a) => { delete a.data.sex_dis.unit; },
        'a unit that is a number': (a) => { a.data.sex_dis.unit = 4; },
    },
});

test('crowd-compare: a distribution that legitimately has no item is empty, not an error; a share of exactly 0 and 1 and a count of 0 are numbers, not "no value"', async () => {
    const a = damaged(answer(), (x) => {
        x.data.sex_dis.data_result = [];
        x.data.age_dis.data_result[0].vertical = 0;
        x.data.age_dis.data_result[1].vertical = 1;
        x.data.age_dis.data_result[0].origin_value = 0;
    });
    const r = await run(['compass', 'crowd-compare'], fakeTransport(() => a), COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().sex.items, []);
    assert.deepEqual(r.json().age.items.slice(0, 2).map((i) => [i.share, i.count]), [[0, 0], [1, DATA.age_dis.data_result[1].origin_value]]);
});

test('crowd-compare: an unknown unit word is kept as the platform wrote it; the shares are never rescaled by the unit', async () => {
    const a = damaged(answer(), (x) => { x.data.sex_dis.unit = 'percent'; });
    const r = await run(['compass', 'crowd-compare'], fakeTransport(() => a), COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().sex.unit, 'percent');
    assert.equal(r.json().sex.items[0].share, DATA.sex_dis.data_result[0].vertical);
});

test('crowd-compare: the epoch dates follow Beijing midnight — at 07:30 Beijing on the 30th, with the platform\'s last day with data the 29th, the window ends on the 29th, and the dates are 00:00 +08:00, not UTC', async () => {
    const { main } = await import('../src/cli.mjs');
    // (before the date picker's configuration was read the window ended on the clock's yesterday, the 29th; now it ends on the picker's last day with data - the same day here, said by the configuration)
    const fake = fakeTransport(() => answer(), { picker: { config: pickerConfig({ latest: '2026-09-29' }) } });
    const out = [];
    const code = await main(['compass', 'crowd-compare'], { stdout: { write: (s) => out.push(s) }, stderr: { write() {} }, env: {}, makeTransport: fake.make, commands: COMMANDS, now: () => Date.parse('2026-09-29T23:30:00Z') });
    assert.equal(code, 0);
    const q = query(fake.sent[0]);
    assert.equal(q.end_date, epoch('2026-09-29'));
    assert.equal(q.begin_date, epoch('2026-09-23'));
    assert.equal(Number(q.end_date) % 86400, 57600, '00:00 Beijing = 16:00 UTC of the day before');
    assert.equal((Number(q.end_date) - Number(q.begin_date)) / 86400, 6);
    assert.deepEqual(JSON.parse(out.join('')).window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-23', end: '2026-09-29', latestDate: '2026-09-29', endsYesterday: true, from: 'data_range_map 21' });
});

test('crowd-compare: the request carries the captured key order and both app headers; no competitor (compare_ids empty) and no crowd scope other than 2 is sent or offered', async () => {
    const fake = fakeTransport(() => answer());
    const r = await run(['compass', 'crowd-compare'], fake, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([...new URL(fake.sent[0].url).searchParams.keys()], ['crowd_scope', 'compare_ids', 'date_type', 'end_date', 'begin_date', 'is_activity', 'single']);
    assert.equal(headerOf(fake.sent[0], 'x-e2e-platform'), 'compass');
    assert.equal(headerOf(fake.sent[0], 'agw-js-conv'), 'str');
    for (const argv of [['--crowd-scope', '1'], ['--compare-ids', '1'], ['--scope', 'visit'], ['--date-type', '23']]) {
        const bad = await run(['compass', 'crowd-compare', ...argv], fakeTransport(() => { throw new Error('nothing may be sent'); }), COMMANDS);
        assert.equal(bad.code, 2, argv.join(' '));
    }
});

test('crowd-compare: the fixture tells its fields apart — every count, share and tgi of the fixture is its own number', () => {
    const rows = Object.values(DATA).flatMap((d) => d.data_result);
    for (const f of ['origin_value', 'vertical', 'tgi', 'point_name']) assert.equal(new Set(rows.map((r) => r[f])).size, rows.length, f);
    assert.ok(rows.some((r) => r.display_name === '') && rows.some((r) => r.display_name !== ''), 'both shapes of display_name');
});

test('crowd-compare: help states the crowd, the window, the units and what was not verified; it is a read command', () => {
    const h = crowdCompare.help;
    assert.match(h.split('\n')[0], /^dy compass crowd-compare — .* \(read only\)$/);
    assert.match(h, /成交人群/);
    assert.match(h, /epoch seconds/);
    assert.match(h, /never individual buyers/);
    assert.match(h, /Not verified/);
    assert.equal(Object.hasOwn(crowdCompare.options, 'execute'), false);
});

// --- compass crowd-compare reads its page's date picker first -------------------------------------------------------------------
// The 竞店分析 page (/shop/race-contrast) asks GET data_range_v2 with data_type shop_competitor_analysis and path /shop/race-contrast once on load (capture race-contrast.json, 2026-09-28: record 69), then
// store_crowd_compare (73). It has this one picker only. The page code says where the 人群对比 section's window comes from: the page builds one picker with bizType "shop_competitor_analysis", its onChange
// (changeData) stores the picker's begin_date / end_date as userDateParam, and the section sends { crowd_scope, compare_ids, ...userDateParam } - the dates in the picker's own form, epoch seconds (shop_market/
// static/js/6179.e53cece4.js @59601 the picker, @10251 the store, @27610 the section). The page shows the section only when the window starts at least 7 days before today, which a 近7天 window ending the last
// day with data does. At 02:38 on 2026-10-10 `dy compass crowd-compare` with no arguments was ACCEPTED with the window 2026-10-03 … 2026-10-09 (exit 0), a day after the platform's last day with data (2026-10-08):
// accepted, not necessarily right - the answer's rows for that window were not compared with the page's.

const CROWD_URL_BEFORE = 'https://compass.jinritemai.com/compass_api/shop/portrait/product_card_analysis/store_crowd_compare?crowd_scope=2&compare_ids=&date_type=21&end_date=1790524800&begin_date=1790006400&is_activity=false&single=false';
const CROWD_PATH = '/compass_api/shop/portrait/product_card_analysis/store_crowd_compare';

test('crowd-compare: the date configuration is the first request - Agw-Js-Conv alone; the crowd request that follows keeps both app headers; with the last day with data usual, the request is byte-for-byte what it was', async () => {
    const fake = fakeTransport(() => answer());
    const r = await run(['compass', 'crowd-compare'], fake, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(fake.order), [RANGE, CROWD_PATH]);
    assert.deepEqual([...new URL(fake.order[0].url).searchParams], [['data_type', 'shop_competitor_analysis'], ['path', '/shop/race-contrast']]);
    assert.deepEqual(fake.order[0].headers, [['Agw-Js-Conv', 'str']]);
    assert.equal(fake.sent[0].url, CROWD_URL_BEFORE);
    assert.deepEqual(fake.sent[0].headers, [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']]);
    assert.equal(fake.sent[0].body, null);
    assert.equal(r.err, '');
});

test('crowd-compare: a last day with data two days before today puts it in the epoch end_date (00:00 Beijing, begin six days earlier), says so once on stderr and in the window', async () => {
    const fake = fakeTransport(() => answer(), { picker: { config: pickerConfig({ latest: LATEST_EARLY }) } });
    const r = await run(['compass', 'crowd-compare'], fake, COMMANDS);
    assert.equal(r.code, 0, r.err);
    const q = query(fake.sent[0]);
    assert.deepEqual([q.end_date, q.begin_date, q.date_type], [epoch('2026-09-27'), epoch('2026-09-21'), '21']);
    assert.deepEqual(r.json().window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-21', end: '2026-09-27', latestDate: '2026-09-27', endsYesterday: false, from: 'data_range_map 21' });
    assert.equal(r.err, '[WINDOW_NOT_YESTERDAY] 罗盘人群对比: the platform has data up to 2026-09-27; the 近7天 window is 2026-09-21 … 2026-09-27 — yesterday\'s data (2026-09-28) is not ready yet\n');
});
