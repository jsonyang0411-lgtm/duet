import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as accountList from '../src/commands/compass/account-list.mjs';
import * as accountTrade from '../src/commands/compass/account-trade.mjs';
import * as accountTrend from '../src/commands/compass/account-trade-trend.mjs';
import { authorIdOption } from '../src/commands/compass/account-common.mjs';
import { CARDS } from '../src/commands/compass/account-trade.mjs';
import { MAX_DAYS, MIN_DAYS, chartDays, checkLabels, daysEndingAt, mmdd } from '../src/commands/compass/day-chart-common.mjs';
import { NOW, damaged, fakeTransport, headerOf, query, readMatrix, run } from './compass-analysis-harness.mjs';
import { pickerAnswered } from './compass-picker-answered.mjs';
import {
    LATEST_EARLY, RANGE, assertConfigRequest, configFailures, dataCalls, pathsOf, pickerConfig, withPickerFetch,
} from './compass-picker-fixtures.mjs';
import { fakeFetch, run as runHttpMain, sessionAt } from './http-helpers.mjs';

// 罗盘 账号交易分析 (account-list, account-trade, account-trade-trend) and the shared day-chart checks. Every id, name and number is made up; the shapes are the ones the 2026-09-28 captures
// of account_list (1 account), transaction_overview and its /trend (119 points) showed. The clock is the harness's (2026-09-29 10:00 Beijing): the 近30天 window is 2026-08-30 … 2026-09-28.
//
// The three commands read their page's date picker first (src/commands/compass/picker-window.mjs): the 账号交易分析 page (/shop/account-analysis) has one picker, shop_account_transaction_analysis. The
// usual configuration the stand-in platform answers has its last day with data on yesterday of the clock, so the windows below are the usual ones; the section at the end of the file runs the
// commands with a last day with data two days before today.

const A = '8100000000000001';
const WINDOW = { begin_date: '2026/08/30 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '23' };
// what the commands report as their window with the usual configuration (data_range_map 23: the 30 days ending yesterday)
const WINDOW_RESULT = { dateType: '23', dateTypeName: '近30天', begin: '2026-08-30', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'data_range_map 23' };
// the picker, as a literal: the page asks GET data_range_v2 with these two values (capture account.json, record 79)
const ACCOUNT_PICKER = { biz: 'shop_account_transaction_analysis', path: '/shop/account-analysis' };
const DAY = 86400e3;
const LAST = Date.UTC(2026, 8, 28);
const dayList = (n, last = LAST) => Array.from({ length: n }, (_, i) => new Date(last - (n - 1 - i) * DAY));
const labelsOf = (n, last = LAST) => dayList(n, last).map((d) => `${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCDate()).padStart(2, '0')}`);

// ---- account-list ----------------------------------------------------------------------------------------------------------------

const acct = (k) => ({ base_info: { author_base_info: { UrlList: [], app_id: '', author_id: `8100000000000${String(k).padStart(3, '0')}`, author_logo: 'https://example.invalid/a.png', author_nick_name: `测试账号${k}`, aweme_id: `2000000${String(k).padStart(4, '0')}`, fans_count: 100 * k + 7, uri: '' } } });
const listAnswer = (n = 2) => ({ st: 0, msg: '', data: Array.from({ length: n }, (_, i) => acct(i + 1)) });
const info = (a, i = 0) => a.data[i].base_info.author_base_info;

readMatrix({
    command: 'account-list', mod: accountList, path: '/compass_api/shop/mall/account_transaction/account_list',
    window: 'last30', picker: ACCOUNT_PICKER, pickerLabel: '罗盘账号列表',
    expectedQuery: () => ({ date_type: '23', begin_date: WINDOW.begin_date, end_date: WINDOW.end_date }),
    expectedHeaders: { 'Agw-Js-Conv': 'str' },
    answer: () => listAnswer(2), noData: true, rawBreak: (a) => { delete a.data; },
    emptyAnswer: () => listAnswer(0),
    expectEmpty: (r) => { assert.equal(r.count, 0); assert.deepEqual(r.accounts, []); },
    expectResult: (r) => {
        assert.equal(r.count, 2);
        assert.deepEqual(r.accounts[0], { authorId: '8100000000000001', name: '测试账号1', awemeId: '20000000001', fansCount: 107 });
        assert.deepEqual(r.accounts[1], { authorId: '8100000000000002', name: '测试账号2', awemeId: '20000000002', fansCount: 207 });
        assert.deepEqual(r.window, WINDOW_RESULT);
        assert.equal(JSON.stringify(r).includes('example.invalid'), false, 'the logo is not in the default projection');
    },
    breakers: {
        'data missing': (a) => { delete a.data; },
        'data an object': (a) => { a.data = {}; },
        'a row that is null': (a) => { a.data[0] = null; },
        'a row without base_info': (a) => { delete a.data[0].base_info; },
        'base_info without author_base_info': (a) => { a.data[0].base_info = {}; },
        'an account without id': (a) => { delete info(a).author_id; },
        'an account id as a number above 2^53': (a) => { info(a).author_id = 9007199254740993; },
        'an account id not digits': (a) => { info(a).author_id = 'abc'; },
        'the same account twice': (a) => { info(a, 1).author_id = info(a, 0).author_id; },
        'a name missing': (a) => { delete info(a).author_nick_name; },
        'a name a number': (a) => { info(a).author_nick_name = 5; },
        'an aweme id missing': (a) => { delete info(a).aweme_id; },
        'fans_count text': (a) => { info(a).fans_count = '107'; },
        'fans_count with a fraction': (a) => { info(a).fans_count = 10.5; },
        'fans_count negative': (a) => { info(a).fans_count = -1; },
        'UrlList missing': (a) => { delete info(a).UrlList; },
        'UrlList an object': (a) => { info(a).UrlList = {}; },
        'the logo missing': (a) => { delete info(a).author_logo; },
        'app_id missing': (a) => { delete info(a).app_id; },
        'uri a number': (a) => { info(a).uri = 3; },
    },
});

// ---- account-trade (the 16 cards) ----------------------------------------------------------------------------------------------------

const cardsAnswer = () => ({
    st: 0, msg: '',
    data: [{
        attributes: CARDS.map(([name], i) => ({ index_display: `测试指标${i}`, index_name: name, index_tip: `测试提示${i}`, index_uuid: 500 + i })),
        metrics: Object.fromEntries(CARDS.map(([name, unit], i) => [name, { out_period_ratio: { unit: 'nan', value: 0 }, value: { unit, value: unit === 'ratio' ? 0.05 + i / 100 : 1000 + i * 13 } }])),
    }],
});
const cardQuery = () => ({
    ...WINDOW, activity_id: '', visual: 'all', selected_index: CARDS.map(([n]) => n).join(','), version: '1', author_id: A,
});

readMatrix({
    command: 'account-trade', mod: accountTrade, path: '/compass_api/shop/mall/account_transaction/transaction_overview', argv: ['--author-id', A],
    window: 'last30', picker: ACCOUNT_PICKER, pickerLabel: '罗盘账号交易概览',
    expectedQuery: cardQuery, expectedHeaders: { 'x-e2e-platform': 'compass', 'Agw-Js-Conv': 'str' },
    answer: cardsAnswer, noData: true, rawBreak: (a) => { delete a.data; },
    extraUsage: [['--author-id', ''], ['--author-id', '0'], ['--author-id', '012'], ['--author-id', 'abc'], ['--author-id', '1,2'], ['--author-id', ' 5'], ['--author-id', '9'.repeat(40)]],
    expectResult: (r) => {
        assert.equal(r.authorId, A);
        assert.equal(r.metrics.length, 16);
        assert.deepEqual(r.metrics.map((m) => m.indicator), CARDS.map(([n]) => n), 'the page\'s order');
        assert.deepEqual(r.metrics[0], { indicator: 'pay_amt', label: '测试指标0', definition: '测试提示0', unit: 'fen', unitCode: 'price', value: 1000, changeRatio: null });
        assert.deepEqual(r.metrics[4], { indicator: 'pay_cnt', label: '测试指标4', definition: '测试提示4', unit: 'count', unitCode: 'number', value: 1052, changeRatio: null });
        assert.deepEqual(r.metrics[3], { indicator: 'refund_amt_ratio', label: '测试指标3', definition: '测试提示3', unit: 'ratio', unitCode: 'ratio', value: 0.08, changeRatio: null });
        assert.equal(r.metrics.every((m) => m.changeRatio === null), true, '"nan" is no value, not a change of 0');
        assert.deepEqual(r.window, WINDOW_RESULT);
    },
    breakers: {
        'data empty': (a) => { a.data = []; },
        'data with two rows': (a) => { a.data.push(JSON.parse(JSON.stringify(a.data[0]))); },
        'attributes missing': (a) => { delete a.data[0].attributes; },
        'attributes in another order': (a) => { a.data[0].attributes.reverse(); },
        'attributes missing one': (a) => { a.data[0].attributes.pop(); },
        'an attribute without label': (a) => { delete a.data[0].attributes[2].index_display; },
        'an attribute without tip': (a) => { delete a.data[0].attributes[2].index_tip; },
        'an attribute without uuid': (a) => { delete a.data[0].attributes[2].index_uuid; },
        'metrics missing': (a) => { delete a.data[0].metrics; },
        'metrics missing one card': (a) => { delete a.data[0].metrics.gpm; },
        'metrics with an extra card': (a) => { a.data[0].metrics.extra_card = a.data[0].metrics.gpm; },
        'a metric that is null': (a) => { a.data[0].metrics.gpm = null; },
        'a metric without value': (a) => { delete a.data[0].metrics.gpm.value; },
        'a metric without out_period_ratio': (a) => { delete a.data[0].metrics.gpm.out_period_ratio; },
        'an amount in the unit number': (a) => { a.data[0].metrics.pay_amt.value.unit = 'number'; },
        'a count in the unit price': (a) => { a.data[0].metrics.pay_cnt.value.unit = 'price'; },
        'a ratio in the unit price': (a) => { a.data[0].metrics.refund_amt_ratio.value.unit = 'price'; },
        'a unit that is a number': (a) => { a.data[0].metrics.pay_amt.value.unit = 3; },
        'a unit missing': (a) => { delete a.data[0].metrics.pay_amt.value.unit; },
        'a value that is text': (a) => { a.data[0].metrics.pay_amt.value.value = '1000'; },
        'a value missing': (a) => { delete a.data[0].metrics.pay_amt.value.value; },
        'a value null': (a) => { a.data[0].metrics.pay_amt.value.value = null; },
        'a change ratio in an unknown unit': (a) => { a.data[0].metrics.pay_amt.out_period_ratio = { unit: 'price', value: 0.1 }; },
        'a change ratio of "ratio" without a number': (a) => { a.data[0].metrics.pay_amt.out_period_ratio = { unit: 'ratio' }; },
        'a change ratio of "ratio" as text': (a) => { a.data[0].metrics.pay_amt.out_period_ratio = { unit: 'ratio', value: '0.1' }; },
        'a change ratio with no unit': (a) => { a.data[0].metrics.pay_amt.out_period_ratio = { value: 0.1 }; },
    },
});

test('account-trade: a change ratio the platform does send is passed on; a real 0 value stays 0; the labels are the platform\'s; the account goes into the request as given', async () => {
    const a = damaged(cardsAnswer(), (x) => {
        x.data[0].metrics.pay_amt.out_period_ratio = { unit: 'ratio', value: 0.25 };
        x.data[0].metrics.pay_cnt.value.value = 0;
        x.data[0].metrics.gpm.out_period_ratio = { unit: 'ratio', value: 0 };
    });
    const fake = fakeTransport(() => a, { picker: true });
    const r = await run(['compass', 'account-trade', '--author-id', '8100000000000002'], fake, { compass: { 'account-trade': accountTrade } });
    assert.equal(r.code, 0, r.err);
    const m = Object.fromEntries(r.json().metrics.map((x) => [x.indicator, x]));
    assert.equal(m.pay_amt.changeRatio, 0.25);
    assert.equal(m.pay_cnt.value, 0);
    assert.equal(m.gpm.changeRatio, 0, 'a real 0 is a change of 0');
    assert.equal(m.refund_amt.changeRatio, null);
    assert.equal(new URL(fake.sent[0].url).searchParams.get('author_id'), '8100000000000002');
    assert.equal(headerOf(fake.sent[0], 'x-e2e-platform'), 'compass');
});

test('account-trade: the fixture tells its fields apart — 16 different values, 16 different labels, tips and uuids', () => {
    const a = cardsAnswer();
    const values = Object.values(a.data[0].metrics).map((m) => m.value.value);
    assert.equal(new Set(values).size, values.length);
    const at = a.data[0].attributes;
    for (const k of ['index_display', 'index_tip', 'index_uuid']) assert.equal(new Set(at.map((x) => x[k])).size, at.length, k);
    assert.equal(CARDS.length, 16);
});

// ---- account-trade-trend ----------------------------------------------------------------------------------------------------------

const N = 119;
const trendAnswer = (n = N, windowDays = 30, last = LAST) => {
    const labels = labelsOf(n, last);
    const line = (base) => ({ display: '', trends: labels.map((x, i) => ({ x, y: base + i * 7 })), type: 1, unit: 2 });
    return {
        st: 0, msg: '',
        data: [{ attributes: [{ index_display: '测试成交额', index_name: 'pay_amt', index_tip: '测试提示甲' }, { index_display: '测试退款额', index_name: 'refund_amt', index_tip: '' }], multi_trends: { pay_amt: line(5000), refund_amt: line(200) } }],
        extra: { begin_date: String(n - windowDays), end_date: String(n - 1), focused_begin_date: String(n - windowDays - 15), focused_end_date: String(n - 1) },
    };
};
const tr = (a) => a.data[0].multi_trends;

// the series is labelled with the window's days, so this matrix cannot hand the picker to the harness (see compass-picker-answered.mjs): it runs on a copy of the command that answers its date
// configuration itself, and the tests a picker command gets are written below with answers built for the window the request carries
readMatrix({
    command: 'account-trade-trend', mod: pickerAnswered(accountTrend), path: '/compass_api/shop/mall/account_transaction/transaction_overview/trend', argv: ['--author-id', A],
    expectedQuery: () => ({ ...WINDOW, activity_id: '', selected_index: 'pay_amt,refund_amt', author_id: A }), expectedHeaders: { 'x-e2e-platform': 'compass', 'Agw-Js-Conv': 'str' },
    answer: () => trendAnswer(), noData: true, rawBreak: (a) => { delete a.data; },
    extraUsage: [['--author-id', ''], ['--author-id', '0'], ['--author-id', 'x']],
    expectResult: (r) => {
        assert.equal(r.authorId, A);
        assert.deepEqual([r.days, r.from, r.to], [119, '2026-06-02', '2026-09-28']);
        assert.deepEqual(r.focus, { begin: '2026-08-15', end: '2026-09-28' });
        assert.deepEqual(r.indicators.map((i) => [i.indicator, i.label, i.definition, i.unitCode, i.points.length]), [['pay_amt', '测试成交额', '测试提示甲', 2, 119], ['refund_amt', '测试退款额', null, 2, 119]]);
        assert.equal(Object.hasOwn(r.indicators[0], 'unit'), false, 'the older format\'s unit code 2 is not named');
        const p = r.indicators[0].points;
        assert.deepEqual(p[0], { date: '2026-06-02', value: 5000, inWindow: false });
        assert.deepEqual(p[88], { date: '2026-08-29', value: 5000 + 88 * 7, inWindow: false });
        assert.deepEqual(p[89], { date: '2026-08-30', value: 5000 + 89 * 7, inWindow: true });
        assert.deepEqual(p[118], { date: '2026-09-28', value: 5000 + 118 * 7, inWindow: true });
        assert.equal(p.filter((x) => x.inWindow).length, 30);
        assert.equal(r.indicators[1].points[118].value, 200 + 118 * 7);
    },
    breakers: {
        'data empty': (a) => { a.data = []; },
        'data with two rows': (a) => { a.data.push(JSON.parse(JSON.stringify(a.data[0]))); },
        'attributes in another order': (a) => { a.data[0].attributes.reverse(); },
        'attributes naming another indicator': (a) => { a.data[0].attributes[1].index_name = 'other'; },
        'an attribute without index_display': (a) => { delete a.data[0].attributes[0].index_display; },
        'an attribute without index_tip': (a) => { delete a.data[0].attributes[0].index_tip; },
        'multi_trends missing': (a) => { delete a.data[0].multi_trends; },
        'multi_trends with another line': (a) => { tr(a).other = tr(a).pay_amt; },
        'multi_trends missing a line': (a) => { delete tr(a).refund_amt; },
        'a line that is null': (a) => { tr(a).pay_amt = null; },
        'a line without trends': (a) => { delete tr(a).pay_amt.trends; },
        'trends an object': (a) => { tr(a).pay_amt.trends = {}; },
        'a line without display': (a) => { delete tr(a).pay_amt.display; },
        'a line display a number': (a) => { tr(a).pay_amt.display = 1; },
        'a line without type': (a) => { delete tr(a).pay_amt.type; },
        'a line type text': (a) => { tr(a).pay_amt.type = '1'; },
        'a line without unit': (a) => { delete tr(a).pay_amt.unit; },
        'a line unit text': (a) => { tr(a).pay_amt.unit = '2'; },
        'the lines of different lengths': (a) => { tr(a).refund_amt.trends.pop(); },
        'a point that is null': (a) => { tr(a).pay_amt.trends[5] = null; },
        'a point without y': (a) => { delete tr(a).pay_amt.trends[60].y; },
        'a point with y text': (a) => { tr(a).pay_amt.trends[60].y = '5'; },
        'a point with y null': (a) => { tr(a).refund_amt.trends[60].y = null; },
        'a point labelled another day': (a) => { tr(a).pay_amt.trends[30].x = '01/01'; },
        'a point without a label': (a) => { delete tr(a).refund_amt.trends[30].x; },
        'two points swapped': (a) => { const t = tr(a).pay_amt.trends; [t[10], t[11]] = [t[11], t[10]]; },
        'extra missing': (a) => { delete a.extra; },
        'extra.begin_date missing': (a) => { delete a.extra.begin_date; },
        'extra.begin_date a number': (a) => { a.extra.begin_date = 89; },
        'extra.begin_date at another day': (a) => { a.extra.begin_date = '88'; },
        'extra.end_date at another day': (a) => { a.extra.end_date = '117'; },
        'extra.end_date past the series': (a) => { a.extra.end_date = '119'; },
        'focused_end_date not the window end': (a) => { a.extra.focused_end_date = '117'; },
        'focused_begin_date after the window start': (a) => { a.extra.focused_begin_date = '90'; },
        'the series shorter than 14 days': (a) => { for (const k of ['pay_amt', 'refund_amt']) tr(a)[k].trends = tr(a)[k].trends.slice(-13); a.extra = { begin_date: '0', end_date: '12', focused_begin_date: '0', focused_end_date: '12' }; },
    },
});

test('account-trade-trend: the series is not assumed to be 119 days — another length that puts the window where extra says and labels every day right is read, one that does not is refused', async () => {
    for (const n of [60, 119, 120, 200]) {
        const r = await run(['compass', 'account-trade-trend', '--author-id', A], fakeTransport(() => trendAnswer(n), { picker: true }), { compass: { 'account-trade-trend': accountTrend } });
        assert.equal(r.code, 0, `${n}: ${r.err}`);
        assert.equal(r.json().days, n);
        assert.equal(r.json().indicators[0].points.length, n);
        assert.equal(r.json().indicators[0].points.filter((p) => p.inWindow).length, 30);
        assert.equal(r.json().to, '2026-09-28');
    }
    // extra of one length on a series of another: the window would sit at other days
    const off = damaged(trendAnswer(119), (a) => { a.extra.begin_date = '59'; a.extra.end_date = '88'; a.extra.focused_end_date = '88'; });
    const bad = await run(['compass', 'account-trade-trend', '--author-id', A], fakeTransport(() => off, { picker: true }), { compass: { 'account-trade-trend': accountTrend } });
    assert.equal(bad.code, 1);
    assert.match(bad.err, /SCHEMA_MISMATCH.*point at/);
});

test('account-trade-trend: a real 0 is a point of 0; the window flag marks exactly positions 89 … 118; the fixture tells its fields apart', async () => {
    const a = damaged(trendAnswer(), (x) => { tr(x).refund_amt.trends[118].y = 0; });
    const r = await run(['compass', 'account-trade-trend', '--author-id', A], fakeTransport(() => a, { picker: true }), { compass: { 'account-trade-trend': accountTrend } });
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().indicators[1].points[118].value, 0);
    const idx = r.json().indicators[0].points.map((p, i) => (p.inWindow ? i : null)).filter((x) => x !== null);
    assert.deepEqual([idx[0], idx.at(-1), idx.length], [89, 118, 30]);
    const ys = [...tr(trendAnswer()).pay_amt.trends, ...tr(trendAnswer()).refund_amt.trends].map((p) => p.y);
    assert.equal(new Set(ys.slice(0, N)).size, N);
    assert.notEqual(ys[0], ys[N]);
});

test('account commands: --author-id is required for the two account-scoped reads and is a usage error that sends nothing when missing or malformed; account-list takes none', async () => {
    for (const [name, mod] of [['account-trade', accountTrade], ['account-trade-trend', accountTrend]]) {
        for (const argv of [[], ['--author-id'], ['--author-id', ''], ['--author-id', 'x']]) {
            const fake = fakeTransport(() => { throw new Error('nothing may be sent'); });
            const r = await run(['compass', name, ...argv], fake, { compass: { [name]: mod } });
            assert.equal(r.code, 2, `${name} ${argv.join(' ')}`);
            assert.equal(fake.box.made, 0);
        }
    }
    const fake = fakeTransport(() => { throw new Error('nothing may be sent'); });
    const r = await run(['compass', 'account-list', '--author-id', A], fake, { compass: { 'account-list': accountList } });
    assert.equal(r.code, 2);
    assert.equal(fake.box.made, 0);
    assert.equal(authorIdOption('9'), '9');
    for (const bad of [undefined, '', '0', '012', '-5', '5 ', 'a1', '1'.repeat(33)]) assert.throws(() => authorIdOption(bad), /--author-id/, String(bad));
});

test('the three account helps are read commands\' — they name the page\'s request, the window, the units and what was not verified', () => {
    for (const [name, mod] of [['account-list', accountList], ['account-trade', accountTrade], ['account-trade-trend', accountTrend]]) {
        const h = mod.help;
        assert.match(h.split('\n')[0], new RegExp(`^dy compass ${name} — .* \\(read only\\)$`), name);
        assert.match(h, /近30天/, name);
        assert.match(h, /Not verified/, name);
        assert.equal(Object.hasOwn(mod.options, 'execute'), false, name);
    }
    assert.match(accountTrade.help, /"nan"/);
    assert.match(accountTrend.help, /not the front end's time unit/);
});

// ---- the shared day-chart checks ----------------------------------------------------------------------------------------------------

test('day-chart-common: days counted back from the window\'s last day, labels checked, positions checked', () => {
    assert.deepEqual(daysEndingAt('2026-03-02', 3), ['2026-02-28', '2026-03-01', '2026-03-02']);
    assert.deepEqual(daysEndingAt('2028-03-01', 2), ['2028-02-29', '2028-03-01']);
    assert.equal(mmdd('2026-09-05'), '09/05');
    const w = { begin: '2026-09-22', end: '2026-09-28' };
    const ok = chartDays({ begin_date: '23', end_date: '29', focused_begin_date: '16', focused_end_date: '29' }, 30, w, 'x');
    assert.deepEqual([ok.begin, ok.end, ok.focusBegin, ok.focusEnd, ok.dates.length, ok.dates[29]], [23, 29, 16, 29, 30, '2026-09-28']);
    assert.doesNotThrow(() => checkLabels(ok.dates.map(mmdd), ok.dates, 'x'));
    assert.throws(() => checkLabels(['09/01', '09/03'], ['2026-09-01', '2026-09-02'], 'x'), /point 1 is labelled 09\/03, not the day 09\/02/);
    const extra = (o) => ({ begin_date: '23', end_date: '29', focused_begin_date: '16', focused_end_date: '29', ...o });
    for (const [what, e, n, re] of [
        ['too short', extra({}), MIN_DAYS - 1, /14 to 400 days/], ['too long', extra({}), MAX_DAYS + 1, /14 to 400 days/], ['a fractional count', extra({}), 30.5, /14 to 400 days/],
        ['a missing position', extra({ begin_date: undefined }), 30, /extra.begin_date is missing/], ['a numeric position', extra({ begin_date: 23 }), 30, /not a position/],
        ['a padded position', extra({ begin_date: '023' }), 30, /not a position/], ['a negative position', extra({ begin_date: '-1' }), 30, /not a position/],
        ['a position past the series', extra({ end_date: '30' }), 30, /points past the 30 days/], ['the window moved', extra({ begin_date: '22' }), 30, /not at the requested window/],
        ['the end moved', extra({ end_date: '28' }), 30, /not at the requested window/], ['a focus not ending with the window', extra({ focused_end_date: '28' }), 30, /focused range/],
        ['a focus starting after the window', extra({ focused_begin_date: '24' }), 30, /focused range/],
    ]) assert.throws(() => chartDays(e, n, w, 'x'), re, what);
    for (const bad of [undefined, null, 'x', []]) assert.throws(() => chartDays(bad, 30, w, 'x'), /"extra" is missing/, String(bad));
});

// ---- the commands read their page's date picker first ---------------------------------------------------------------------------------------
// The 账号交易分析 page (/shop/account-analysis) asks GET data_range_v2 with data_type shop_account_transaction_analysis and that path before it asks for anything (capture account.json: the
// configuration at record 79, account_list at 84, the trend at 95, the cards at 96), and its header component hands the picker's value to the account list and, through the page's state, to the
// cards and the trend (the page code, shop_business_analysis.b151fc57.js, offsets in the commands' headers). account-list was ACCEPTED at 02:38 on 2026-10-10 with the 30 days ending
// "yesterday" by the clock (2026-09-10 … 2026-10-09); account-trade and account-trade-trend, run at 03:18 with an author id from account-list, answered st 100003 「参数校验失败」.

/** The day a request's end_date names, as YYYY-MM-DD. */
const endOfRequest = (req) => new URL(req.url).searchParams.get('end_date').slice(0, 10).replace(/\//g, '-');
const ACCOUNT_URL = 'https://compass.jinritemai.com/compass_api/shop/mall/account_transaction';
const CONV_HEADERS_LIST = [['Agw-Js-Conv', 'str']];
const APP_HEADERS_LIST = [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']];
const ACCOUNT_COMMANDS = [
    {
        command: 'account-list', mod: accountList, label: '罗盘账号列表', argv: [], headers: CONV_HEADERS_LIST,
        // what each command sent with the test clock BEFORE it read the configuration (printed from the parent commit): the usual case must still send exactly this
        urlBefore: `${ACCOUNT_URL}/account_list?begin_date=2026%2F08%2F30+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=23`,
        answer: () => listAnswer(2),
    },
    {
        command: 'account-trade', mod: accountTrade, label: '罗盘账号交易概览', argv: ['--author-id', A], headers: APP_HEADERS_LIST,
        urlBefore: `${ACCOUNT_URL}/transaction_overview?begin_date=2026%2F08%2F30+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=23&activity_id=&visual=all&selected_index=pay_amt%2Csameday_pay_refund_amt%2Csettle_amt%2Crefund_amt_ratio%2Cpay_cnt%2Creal_refund_cnt%2Crefund_amt%2Cpay_ucnt%2Cavg_pay_user_amt%2Cgpm%2Cproduct_show_ucnt%2Cproduct_click_ucnt%2Cproduct_show_cnt%2Cproduct_click_cnt%2Cproduct_show_click_pv_ratio%2Cproduct_click_pay_pv_ratio&version=1&author_id=${A}`,
        answer: () => cardsAnswer(),
    },
    {
        command: 'account-trade-trend', mod: accountTrend, label: '罗盘账号交易趋势', argv: ['--author-id', A], headers: APP_HEADERS_LIST,
        urlBefore: `${ACCOUNT_URL}/transaction_overview/trend?begin_date=2026%2F08%2F30+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=23&activity_id=&selected_index=pay_amt%2Crefund_amt&author_id=${A}`,
        // the series ends at the window's last day, so the answer is built for the day the request carries
        answer: (end) => trendAnswer(N, 30, Date.parse(`${end}T00:00:00Z`)),
    },
];

for (const c of ACCOUNT_COMMANDS) {
    const commands = { compass: { [c.command]: c.mod } };
    const go = (fake, extra = []) => run(['compass', c.command, ...c.argv, ...extra], fake, commands);
    const early = () => fakeTransport((req) => c.answer(endOfRequest(req)), { picker: { config: pickerConfig({ latest: LATEST_EARLY }) } });

    test(`${c.command}: the first request is the page's date configuration (${ACCOUNT_PICKER.biz}, ${ACCOUNT_PICKER.path}); the page's request follows with the 30 days the configuration gives - a last day with data two days before today, and the request does not carry yesterday`, async () => {
        const fake = early();
        const r = await go(fake);
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(pathsOf(fake.order), [RANGE, c.mod.PATH], 'the configuration alone first, then the request');
        assertConfigRequest(fake.order[0], ACCOUNT_PICKER);
        assert.deepEqual(c.mod.PICKER, ACCOUNT_PICKER);
        assert.deepEqual([query(fake.sent[0]).date_type, query(fake.sent[0]).begin_date, query(fake.sent[0]).end_date], ['23', '2026/08/29 00:00:00', '2026/09/27 00:00:00']);
        assert.doesNotMatch(fake.sent[0].url, /2026%2F09%2F28/, 'yesterday (2026-09-28) is not asked for');
        assert.deepEqual(r.json().window, { dateType: '23', dateTypeName: '近30天', begin: '2026-08-29', end: '2026-09-27', latestDate: '2026-09-27', endsYesterday: false, from: 'data_range_map 23' });
        assert.equal(r.err, `[WINDOW_NOT_YESTERDAY] ${c.label}: the platform has data up to 2026-09-27; the 近30天 window is 2026-08-29 … 2026-09-27 — yesterday's data (2026-09-28) is not ready yet\n`);
        if (c.command === 'account-trade-trend') {
            assert.deepEqual([r.json().days, r.json().from, r.json().to], [119, '2026-06-01', '2026-09-27'], 'the series ends at the picker\'s last day');
            assert.equal(r.json().indicators[0].points.filter((p) => p.inWindow).length, 30);
        }
    });

    test(`${c.command}: with a last day with data of yesterday the request is byte-for-byte the one sent before the configuration was read - the same URL, the same headers - and the run is silent`, async () => {
        const fake = fakeTransport((req) => c.answer(endOfRequest(req)), { picker: true });
        const r = await go(fake);
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(pathsOf(fake.order), [RANGE, c.mod.PATH]);
        assert.equal(fake.sent[0].url, c.urlBefore);
        assert.equal(fake.sent[0].method, 'GET');
        assert.equal(fake.sent[0].body, null);
        assert.deepEqual(fake.sent[0].headers, c.headers, 'the data request keeps its headers; the configuration read carries Agw-Js-Conv alone, as the captured one did');
        assert.deepEqual(r.json().window, WINDOW_RESULT);
        assert.equal(r.err, '');
        // the picker's own rule when the configuration has no entry for 近30天: the 30 days ending the last day with data - the same window
        const bare = fakeTransport((req) => c.answer(endOfRequest(req)), { picker: { config: pickerConfig({ without: [23] }) } });
        const b = await go(bare);
        assert.equal(b.code, 0, b.err);
        assert.equal(bare.sent[0].url, c.urlBefore);
        assert.equal(b.json().window.from, 'max_date − 29 days');
    });

    test(`${c.command}: a configuration that cannot be read ends the run with its own error before the request - nothing falls back to yesterday, nothing is sent twice`, async () => {
        for (const [what, f] of Object.entries(configFailures(c.label, { windowName: '近30天', otherShape: c.answer('2026-09-28') }))) {
            const fake = fakeTransport(() => { throw new Error('must not send'); }, { picker: { config: f.config, status: f.status ?? 200 } });
            const r = await go(fake);
            assert.equal(r.code, f.code, `${what}: ${r.err}`);
            assert.match(r.err, f.error, what);
            assert.equal(r.out, '', `${what}: nothing is printed as a result`);
            assert.deepEqual(pathsOf(fake.order), [RANGE], `${what}: the configuration was asked once and nothing after it`);
            assert.equal(fake.sent.length, 0, what);
            assert.doesNotMatch(r.err, /WINDOW_NOT_YESTERDAY/, what);
        }
    });

    test(`${c.command}: --raw keeps the answer and the window; a usage error is raised before the transport exists - not even the configuration is read`, async () => {
        const raw = early();
        const w = await go(raw, ['--raw']);
        assert.equal(w.code, 0, w.err);
        assert.deepEqual(pathsOf(raw.order), [RANGE, c.mod.PATH]);
        assert.deepEqual([w.json().window.end, w.json().window.endsYesterday], ['2026-09-27', false]);
        assert.deepEqual(w.json().response, c.answer('2026-09-27'));
        const none = fakeTransport(() => { throw new Error('must not send'); }, { picker: true });
        for (const argv of [['--date', '2026-09-27'], ...(c.argv.length > 0 ? [[]] : [])]) {
            assert.equal((await run(['compass', c.command, ...argv], none, commands)).code, 2, argv.join(' '));
        }
        assert.deepEqual([none.order.length, none.box.made], [0, 0]);
    });

    test(`${c.command} over HTTP: the configuration is read first through fetch in the picker's form, then the request with its window; a wall on the configuration ends the run after that one request`, async () => {
        const file = sessionAt(['compass']);
        const extra = { commands, now: NOW };
        const args = ['compass', c.command, ...c.argv, '--transport', 'http', '--session-file', file];
        const fetchEarly = fakeFetch(withPickerFetch(({ url }) => c.answer(url.searchParams.get('end_date').slice(0, 10).replace(/\//g, '-')), () => pickerConfig({ latest: LATEST_EARLY })));
        const r = await runHttpMain(args, { fetch: fetchEarly, extra });
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(fetchEarly.calls.map((x) => new URL(x.url).pathname), [RANGE, c.mod.PATH]);
        const [first, second] = fetchEarly.calls;
        assert.equal(first.method, 'GET');
        assert.deepEqual([...new URL(first.url).searchParams], [['data_type', ACCOUNT_PICKER.biz], ['path', ACCOUNT_PICKER.path]]);
        assert.equal(Object.fromEntries(Object.entries(first.headers).map(([k, v]) => [k.toLowerCase(), v]))['agw-js-conv'], 'str');
        assert.equal(new URL(second.url).searchParams.get('end_date'), '2026/09/27 00:00:00');
        assert.equal(r.json().transport.kind, 'http');
        assert.equal(r.json().transport.platformRequests, 2, 'the configuration read is one request more than the request alone');
        assert.match(r.err, /\[WINDOW_NOT_YESTERDAY\]/);
        const wall = fakeFetch(withPickerFetch(() => { throw new Error('must not send'); }, () => new Response(JSON.stringify({ st: 1, msg: 'too many requests' }), { status: 429, headers: { 'content-type': 'application/json' } })));
        const w = await runHttpMain(args, { fetch: wall, extra });
        assert.equal(w.code, 76, w.err);
        assert.equal(wall.calls.length, 1, 'a wall on the configuration: nothing is asked after it, nothing is retried');
        const emptyData = fakeFetch(withPickerFetch(() => new Response('', { status: 200 })));
        const e = await runHttpMain(args, { fetch: emptyData, extra });
        assert.equal(e.code, 1);
        assert.match(e.err, /SCHEMA_MISMATCH.*the answer is not JSON \(HTTP 200, 0 bytes\)/);
        assert.equal(dataCalls(emptyData).length, 1, 'the configuration, then the request: no retry');
    });
}

test('account-trade-trend: with the picker\'s last day two days before today the series is labelled and positioned for THAT window - an answer built for yesterday\'s window is refused, not read as the picker\'s', async () => {
    const stale = fakeTransport(() => trendAnswer(), { picker: { config: pickerConfig({ latest: LATEST_EARLY }) } });
    const r = await run(['compass', 'account-trade-trend', '--author-id', A], stale, { compass: { 'account-trade-trend': accountTrend } });
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH/);
    assert.equal(r.out, '');
});
