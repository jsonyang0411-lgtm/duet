import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as coreIndex from '../src/commands/compass/core-index.mjs';
import { NOW, fakeTransport, run } from './compass-analysis-harness.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';
import { LATEST_EARLY, RANGE, assertConfigRequest, configFailures, dataCalls, pathsOf, pickerConfig, withPickerFetch } from './compass-picker-fixtures.mjs';

// `compass core-index` reads the home page's date picker first when it is asked for 近1天 without a day (--date-type 20 alone): the picker's 近1天 window is the last day the platform has data for. Every
// other way to call it keeps the day the caller gave or the real-time card, and reads no configuration. Offline; every number is made up. The harness clock is 2026-09-29 10:00 Beijing: yesterday is 2026-09-28.
//
// Evidence of the picker (grade A for the request, B for the rule): the 罗盘 home page (/shop) asks GET data_range_v2 with data_type shop_transaction_overview_v3 and path /shop before its first core_index_v3
// (capture compass-shop.json, 2026-09-28: the configuration at record 72, core_index_v3 at 108 with date_type 1, 实时); its header picker is built with bizType "shop_transaction_overview_v3"
// (shop_home/static/js/async/shop_home.cb4bfbe2.js @5961); clicking 近1天 made the page send core_index_v3 with date_type 20 and begin = end = yesterday (compass-day-1.json, a daytime capture). 近1天 has no range of
// its own in the configurations read at 02:44 on 2026-10-10 (no data_range_map entry for 20), so the picker's rule gives the last day with data. NOT seen: the home page's configuration or its 近1天 request in the
// early hours.

const commands = { compass: { 'core-index': coreIndex } };
const CARD_PATH = '/compass_api/shop/common/homepage/core_index_v3';
const PICKER = { biz: 'shop_transaction_overview_v3', path: '/shop' };
const card = () => ({
    st: 0, msg: '',
    data: { module_data: { homepage_core_index: { compass_general_multi_index_card_value: { basic_meta: [], meta: [], data: [{
        pay_amt: { index_value: { value: { unit: 3, value: 1200 }, last_value: { unit: 3, value: 1000 }, last_period_change: { unit: 3, value: 200 }, out_period_ratio: { unit: 4, value: 0.2 } } },
    }] } } } },
});
const INDICATORS = 'income_amt%2Cpay_amt%2Csettlement_amt_pay_time%2Cpay_cnt%2Cproduct_show_ucnt%2Cproduct_click_ucnt%2Cper_usr_pay_amt%2Cpay_ucnt%2Crfndsuc_amt%2Crfndsuc_amt_pay_time%2Crefund_amt_rate%2Crefund_amt%2Crefund_order_cnt%2Crefund_order_cnt_pay_time%2Cproduct_show_click_ucnt_ratio%2Cproduct_click_pay_ucnt_ratio';
/** The URL the command sent before it knew the picker, for a given day and date_type (captured from the parent commit with --date-type 20 --date <day>, and with --date <day>). */
const urlFor = (day, dateType) => `https://compass.jinritemai.com${CARD_PATH}?begin_date=${day.replace(/-/g, '%2F')}+00%3A00%3A00&end_date=${day.replace(/-/g, '%2F')}+00%3A00%3A00&date_type=${dateType}&activity_id=&index_selected=${INDICATORS}&operate_type=0`;

test('core-index --date-type 20 (no --date): the home page\'s date configuration is the first request, alone, in the picker\'s form; the card follows with the picker\'s 近1天 day', async () => {
    const fake = fakeTransport(card, { picker: true });
    const r = await run(['compass', 'core-index', '--date-type', '20'], fake, commands);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(fake.order), [RANGE, CARD_PATH]);
    assertConfigRequest(fake.order[0], PICKER);
    assert.deepEqual({ biz: coreIndex.PICKER.biz, path: coreIndex.PICKER.path }, PICKER);
    assert.equal(fake.sent[0].url, urlFor('2026-09-28', 20), 'with yesterday as the last day with data the card request is the one `--date-type 20 --date <yesterday>` always sent');
    assert.deepEqual(fake.sent[0].headers, []);
    const res = r.json();
    assert.deepEqual([res.date, res.dateType, res.dateTypeName], ['2026-09-28', '20', '近1天']);
    assert.deepEqual(res.window, { dateType: '20', dateTypeName: '近1天', begin: '2026-09-28', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'max_date' });
    assert.equal(r.err, '');
});

test('core-index --date-type 20 (no --date): a last day with data two days before today is the day asked for (begin = end), said once on stderr and in the window', async () => {
    const fake = fakeTransport(card, { picker: { config: pickerConfig({ latest: LATEST_EARLY }) } });
    const r = await run(['compass', 'core-index', '--date-type', '20'], fake, commands);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent[0].url, urlFor('2026-09-27', 20));
    assert.deepEqual(r.json().window, { dateType: '20', dateTypeName: '近1天', begin: '2026-09-27', end: '2026-09-27', latestDate: '2026-09-27', endsYesterday: false, from: 'max_date' });
    assert.equal(r.json().date, '2026-09-27');
    assert.equal(r.err, '[WINDOW_NOT_YESTERDAY] 罗盘首页核心指标: the platform has data up to 2026-09-27; the 近1天 window is 2026-09-27 … 2026-09-27 — yesterday\'s data (2026-09-28) is not ready yet\n');
    // the picker's own range for 近1天 wins when the configuration sets both bounds
    const own = fakeTransport(card, { picker: { config: pickerConfig({ latest: LATEST_EARLY, own: { 20: { from: '2026-09-26', to: '2026-09-26' } } }) } });
    const o = await run(['compass', 'core-index', '--date-type', '20'], own, commands);
    assert.equal(o.code, 0, o.err);
    assert.equal(o.json().window.from, 'data_range_map 20');
    assert.equal(own.sent[0].url, urlFor('2026-09-26', 20));
});

test('core-index --date-type 20 (no --date): the note is on stderr BEFORE the card is asked - not after it - and it is the only note when the card is refused', async () => {
    const atRequest = [];
    const fake = fakeTransport(() => { atRequest.push(fake.stderrNow()); return { st: 100704, msg: '测试：服务器错误' }; }, { picker: { config: pickerConfig({ latest: LATEST_EARLY }) } });
    const r = await run(['compass', 'core-index', '--date-type', '20'], fake, commands);
    assert.equal(r.code, 1, r.err);
    assert.match(r.err, /\[PLATFORM_ERROR\] 罗盘首页核心指标: st 100704 — 测试：服务器错误/);
    assert.deepEqual(atRequest, ['[WINDOW_NOT_YESTERDAY] 罗盘首页核心指标: the platform has data up to 2026-09-27; the 近1天 window is 2026-09-27 … 2026-09-27 — yesterday\'s data (2026-09-28) is not ready yet\n'],
        'one card request, and the note was already written when it was made');
    assert.equal(r.err.split('\n').filter((line) => line.startsWith('[WINDOW_NOT_YESTERDAY]')).length, 1, 'the only note');
    assert.ok(r.err.indexOf('[WINDOW_NOT_YESTERDAY]') < r.err.indexOf('[PLATFORM_ERROR]'), 'before the refusal');
    assert.equal(r.out, '');
});

test('core-index --date-type 20 --raw: the platform\'s whole answer and the window the picker gave (latestDate, endsYesterday, from) - the picker\'s fields are in every output form', async () => {
    const fake = fakeTransport(card, { picker: { config: pickerConfig({ latest: LATEST_EARLY }) } });
    const r = await run(['compass', 'core-index', '--date-type', '20', '--raw'], fake, commands);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().window, { dateType: '20', dateTypeName: '近1天', begin: '2026-09-27', end: '2026-09-27', latestDate: '2026-09-27', endsYesterday: false, from: 'max_date' });
    assert.deepEqual(r.json().response, card());
    assert.equal(r.json().date, '2026-09-27');
    assert.equal(r.json().rows, undefined, '--raw keeps the answer, not the rows');
});

test('core-index --date-type 20: an --indicators list that names nothing is a usage error before the transport exists - not even the page\'s date configuration is read for it', async () => {
    for (const indicators of [',', ' , ,']) {
        const fake = fakeTransport(() => { throw new Error('must not send'); }, { picker: true });
        const r = await run(['compass', 'core-index', '--date-type', '20', '--indicators', indicators], fake, commands);
        assert.equal(r.code, 2, `${JSON.stringify(indicators)}: ${r.err}`);
        assert.match(r.err, /--indicators is empty/);
        assert.deepEqual([fake.order.length, fake.box.made], [0, 0], `${JSON.stringify(indicators)}: nothing was sent and no transport was opened`);
    }
});

test('core-index: a day the caller gives stays the caller\'s - no configuration is read; the real-time card and a past day are untouched', async () => {
    for (const [argv, url, dateType] of [
        [['--date-type', '20', '--date', '2026-09-28'], urlFor('2026-09-28', 20), '20'],
        [['--date', '2026-09-27'], urlFor('2026-09-27', 2), '2'],
        [[], urlFor('2026-09-29', 1), '1'],
    ]) {
        const fake = fakeTransport(card, { picker: { config: pickerConfig({ latest: LATEST_EARLY }) } });
        const r = await run(['compass', 'core-index', ...argv], fake, commands);
        assert.equal(r.code, 0, `${argv.join(' ')}: ${r.err}`);
        assert.equal(fake.configs.length, 0, `${argv.join(' ')}: no configuration`);
        assert.deepEqual(pathsOf(fake.order), [CARD_PATH]);
        assert.equal(fake.sent[0].url, url, argv.join(' '));
        assert.equal(r.json().dateType, dateType);
        assert.equal(r.json().window, undefined, 'only a day taken from the picker says where it came from');
        assert.equal(r.err, '');
    }
    // 近1天 for a day that is not yesterday is still a usage error, and nothing is read for it
    const bad = fakeTransport(() => { throw new Error('must not send'); }, { picker: true });
    const r = await run(['compass', 'core-index', '--date-type', '20', '--date', '2026-09-20'], bad, commands);
    assert.equal(r.code, 2);
    assert.match(r.err, /yesterday \(2026-09-28\) only/);
    assert.deepEqual([bad.order.length, bad.box.made], [0, 0]);
});

test('core-index --date-type 20: a configuration that cannot be read ends the run with its own error before the card - no yesterday as a fallback, nothing sent twice', async () => {
    for (const [what, c] of Object.entries(configFailures('罗盘首页核心指标', { windowName: '近1天', otherShape: card() }))) {
        const fake = fakeTransport(() => { throw new Error('must not send'); }, { picker: { config: c.config, status: c.status ?? 200 } });
        const r = await run(['compass', 'core-index', '--date-type', '20'], fake, commands);
        assert.equal(r.code, c.code, `${what}: ${r.err}`);
        assert.match(r.err, c.error, what);
        assert.equal(r.out, '', what);
        assert.deepEqual(pathsOf(fake.order), [RANGE], what);
        assert.equal(fake.sent.length, 0, what);
    }
});

test('core-index --date-type 20 over HTTP: the configuration first through fetch, then the card with the picker\'s day; the configuration read is one request more', async () => {
    const file = sessionAt(['compass']);
    const f = fakeFetch(withPickerFetch(() => card(), () => pickerConfig({ latest: LATEST_EARLY })));
    const r = await runHttp(['compass', 'core-index', '--date-type', '20', '--transport', 'http', '--session-file', file], { fetch: f, extra: { commands, now: NOW } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(f.calls.map((c) => new URL(c.url).pathname), [RANGE, CARD_PATH]);
    assert.deepEqual([...new URL(f.calls[0].url).searchParams], [['data_type', 'shop_transaction_overview_v3'], ['path', '/shop']]);
    assert.equal(dataCalls(f).length, 1);
    assert.equal(new URL(f.calls[1].url).searchParams.get('end_date'), '2026/09/27 00:00:00');
    assert.equal(r.json().transport.platformRequests, 2);
    assert.match(r.err, /\[WINDOW_NOT_YESTERDAY\]/);
    const plain = fakeFetch(withPickerFetch(() => card()));
    const p = await runHttp(['compass', 'core-index', '--transport', 'http', '--session-file', file], { fetch: plain, extra: { commands, now: NOW } });
    assert.equal(p.code, 0, p.err);
    assert.deepEqual(plain.calls.map((c) => new URL(c.url).pathname), [CARD_PATH], 'the real-time card reads no configuration over HTTP either');
});

test('core-index: help says what --date-type 20 does with and without a day, and what was not verified', () => {
    const h = coreIndex.help;
    assert.match(h, /20 近1天/);
    assert.match(h, /shop_transaction_overview_v3/);
    assert.match(h, /\[WINDOW_NOT_YESTERDAY\]/);
    assert.match(h, /Not verified: .*the configuration read first/s);
});
