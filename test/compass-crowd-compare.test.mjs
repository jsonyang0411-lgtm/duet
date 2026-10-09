import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as crowdCompare from '../src/commands/compass/crowd-compare.mjs';
import { NOW, damaged, fakeTransport, headerOf, query, readMatrix, run } from './compass-analysis-harness.mjs';

// 罗盘 人群对比 (crowd-compare): the shop's paying crowd by sex / age / province / consumption level. Every number and text is made up; the answer shape is the one the
// 2026-09-28 capture of store_crowd_compare showed. The clock is the harness's (2026-09-29 10:00 Beijing): the window is 2026-09-22 … 2026-09-28.

const COMMANDS = { compass: { 'crowd-compare': crowdCompare } };
const epoch = (d) => String(Date.parse(`${d}T00:00:00+08:00`) / 1000);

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
    answer,
    expectResult: (r) => {
        assert.deepEqual(r.window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-22', end: '2026-09-28' });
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

test('crowd-compare: the epoch dates follow Beijing midnight — at 07:30 Beijing on the 30th the window ends on the 29th, and the dates are 00:00 +08:00, not UTC', async () => {
    const { main } = await import('../src/cli.mjs');
    const fake = fakeTransport(() => answer());
    const out = [];
    const code = await main(['compass', 'crowd-compare'], { stdout: { write: (s) => out.push(s) }, stderr: { write() {} }, env: {}, makeTransport: fake.make, commands: COMMANDS, now: () => Date.parse('2026-09-29T23:30:00Z') });
    assert.equal(code, 0);
    const q = query(fake.sent[0]);
    assert.equal(q.end_date, epoch('2026-09-29'));
    assert.equal(q.begin_date, epoch('2026-09-23'));
    assert.equal(Number(q.end_date) % 86400, 57600, '00:00 Beijing = 16:00 UTC of the day before');
    assert.equal((Number(q.end_date) - Number(q.begin_date)) / 86400, 6);
    assert.deepEqual(JSON.parse(out.join('')).window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-23', end: '2026-09-29' });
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
