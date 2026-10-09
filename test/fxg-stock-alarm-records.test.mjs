import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as stockAlarmRecords from '../src/commands/fxg/stock-alarm-records.mjs';
import { KINDS, alarmWindow, parseRecordRow, readFilter, recordRow, recordsPage, recordsRequest, sourceListText } from '../src/commands/fxg/stock-alarm-records.mjs';
import { beijingTime } from '../src/read.mjs';
import { SITES } from '../src/sites.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';
import { LOGIN_ANSWER, answered, makePlatform, runCli } from './fxg-write-helpers.mjs';

// fxg stock-alarm-records: the records list of 自定义预警 (GET /stock/alarm/custom_record_list). Run through the real dispatch by the io.commands hook (a fake DevTools
// connection behind the real PageTransport), and once over HTTP through an injected fetch. The answer shape is the one the page's code reads (no capture holds an answer of
// this endpoint); every id, name and number here is made up.

const COMMANDS = { fxg: { 'stock-alarm-records': stockAlarmRecords } };
const BASE = 'https://fxg.jinritemai.com/stock/alarm/custom_record_list';
const COMMON = 'appid=1&_bid=ffa_order&aid=4272';
const closedAll = (p) => assert.equal(p.closed, p.made, 'every transport that was made was closed');
const P1 = '2000000000000000201';
const P2 = '2000000000000000202';
const P3 = '2000000000000000203';
const S11 = '1734000000000011';
const S21 = 1734000000000021; // sent as a JSON number
const DAY = 86400;
const nowSeconds = () => Math.floor(Date.now() / 1000);

/** Four records that differ in every field the command shows; the appear times are relative to now so the window filters bite. */
function initial() {
    const now = nowSeconds();
    return [
        { alarm_record_id: '6000000000000001', product_info: { product_id: P1, product_name: '测试商品甲' }, custom_alarm_type: 1, custom_subject_type: 1, alarm_status: 1, ignored: false, custom_alarm_threshold: '100', loss_gmv: 1234.5, setting_source: 0, appear_reason: 'trade', alarm_appear_time: now - 1 * DAY, actions: ['ignore', 'replenish'] },
        { alarm_record_id: 6000000000000002, product_info: { product_id: P1, product_name: '测试商品甲' }, sku_info: { sku_id: S11 }, custom_alarm_type: 1, custom_subject_type: 2, alarm_status: 2, ignored: false, custom_alarm_threshold: 20, loss_gmv: null, setting_source: 3, appear_reason: 'trade_reverse', alarm_appear_time: now - 2 * DAY, actions: ['ignore'] },
        { alarm_record_id: '6000000000000003', product_info: { product_id: P2, product_name: '测试商品乙' }, sku_info: { sku_id: S21 }, custom_alarm_type: 2, custom_subject_type: 2, alarm_status: 1, ignored: true, ignore_reason: '商品不再销售', custom_alarm_threshold: null, loss_gmv: '88.00', setting_source: 2, appear_reason: 'backend', alarm_appear_time: now - 10 * DAY, actions: ['show_ignore_reason'] },
        { alarm_record_id: '6000000000000004', product_info: { product_id: P3, product_name: '测试商品丙' }, custom_alarm_type: 3, custom_subject_type: 1, alarm_status: 3, ignored: false, custom_alarm_threshold: '5.50', loss_gmv: 0, setting_source: 1, appear_reason: 'modify_threshold', alarm_appear_time: now - 3 * DAY, actions: [] },
    ];
}

/** The platform: filters the records the way the page's form would, pages them, answers { data, total }; `state.answer(rows, url, all)` may change what it says. */
function recordsPlatform(state) {
    return makePlatform(({ url }) => {
        if (url.pathname !== '/stock/alarm/custom_record_list') return answered(url.href, { code: 999, msg: `unexpected ${url.pathname}` });
        state.asked.push(url.href);
        const q = url.searchParams;
        const list = (name) => (q.has(name) ? q.get(name).split(',') : null);
        const sources = list('setting_source_list');
        const reasons = list('appear_reason_list');
        const all = state.records.filter((r) => (q.get('skip_ignore') !== '1' || r.ignored !== true)
            && (!q.has('alarm_status') || String(r.alarm_status) === q.get('alarm_status'))
            && (!q.has('custom_alarm_type') || String(r.custom_alarm_type) === q.get('custom_alarm_type'))
            && (!q.has('custom_subject_type') || String(r.custom_subject_type) === q.get('custom_subject_type'))
            && (!q.has('start_time') || (r.alarm_appear_time >= Number(q.get('start_time')) && r.alarm_appear_time <= Number(q.get('end_time'))))
            && (sources === null || sources.includes(String(r.setting_source)))
            && (reasons === null || reasons.includes(r.appear_reason)));
        const page = Number(q.get('page'));
        const size = Number(q.get('pageSize'));
        const rows = all.slice(page * size, (page + 1) * size);
        return answered(url.href, state.answer ? state.answer(rows, url, all) : { code: 0, msg: 'success', data: rows, total: all.length });
    });
}
const fresh = (extra = {}) => ({ records: initial(), asked: [], ...extra });
const ids = (r) => r.json().rows.map((x) => x.alarmRecordId);

test('the fixture tells its fields apart: distinct record ids, products, thresholds, sources, reasons and times; ids in both types; every state and kind appears', () => {
    const rows = initial();
    for (const key of ['alarm_record_id', 'setting_source', 'appear_reason', 'alarm_appear_time', 'alarm_status']) assert.equal(new Set(rows.map((r) => String(r[key]))).size, key === 'alarm_status' ? 3 : 4, key);
    assert.deepEqual(new Set(rows.map((r) => typeof r.alarm_record_id)), new Set(['string', 'number']));
    assert.deepEqual(new Set(rows.map((r) => r.custom_alarm_type)), new Set([1, 2, 3]));
    assert.deepEqual(rows.map((r) => r.ignored), [false, false, true, false]);
    assert.equal(new Set(rows.map((r) => r.product_info.product_id)).size, 3);
});

test('request fidelity: page 0, pageSize 10, skip_ignore 1 and the 7-day window by default — in the page\'s order — with the ffa-order common query and no page SDK fields', async () => {
    const before = alarmWindow(7);
    const p = recordsPlatform(fresh());
    const r = await runCli(['fxg', 'stock-alarm-records'], p, COMMANDS);
    const after = alarmWindow(7);
    assert.equal(r.code, 0, r.err);
    assert.equal(p.requests.length, 1);
    const url = new URL(p.requests[0].url);
    assert.deepEqual([p.requests[0].method, p.requests[0].body, url.origin + url.pathname], ['GET', null, BASE]);
    assert.deepEqual([...url.searchParams.keys()], ['page', 'pageSize', 'skip_ignore', 'start_time', 'end_time', 'appid', '_bid', 'aid']);
    assert.deepEqual([url.searchParams.get('page'), url.searchParams.get('pageSize'), url.searchParams.get('skip_ignore')], ['0', '10', '1']);
    assert.ok([before, after].some((w) => url.searchParams.get('start_time') === String(w.start) && url.searchParams.get('end_time') === String(w.end)), 'the window of the day the command ran');
    assert.equal(p.requests[0].url.endsWith(`&${COMMON}`), true);
    for (const added of ['__token', '_lid', 'a_bogus', 'verifyFp', 'fp']) assert.equal(url.searchParams.has(added), false, added);
    assert.deepEqual(p.ledger.map((l) => l.purpose), ['request'], 'a read');
    closedAll(p);
});

test('--days all and --include-ignored leave out the window and skip_ignore: the request is the paging and the common query only', async () => {
    const p = recordsPlatform(fresh());
    const r = await runCli(['fxg', 'stock-alarm-records', '--days', 'all', '--include-ignored', '--page-size', '20'], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.equal(p.requests[0].url, `${BASE}?page=0&pageSize=20&${COMMON}`);
    assert.equal(r.json().filter.window, null);
    assert.equal(r.json().filter.days, null);
    assert.equal(r.json().filter.includeIgnored, true);
    assert.equal(r.json().returned, 4, 'nothing filtered out: the ignored record and the old one are in');
});

test('the filters the page\'s form has, as the page\'s formatRequest sends them: a kind -> type + subject with the status and the window; the sources (商家 expanded) and the reasons comma-joined WITHOUT a kind', async () => {
    // with a kind chosen the page\'s formatRequest returns right after mapping it (raw offset 39900): kind, status and window are the whole of that form
    const withKind = recordsPlatform(fresh());
    const k = await runCli(['fxg', 'stock-alarm-records', '--status', '1', '--kind', 'sku-stock', '--days', '30'], withKind, COMMANDS);
    assert.equal(k.code, 0, k.err);
    const kurl = new URL(withKind.requests[0].url);
    assert.deepEqual([...kurl.searchParams.entries()].filter(([key]) => !['start_time', 'end_time'].includes(key)), [
        ['page', '0'], ['pageSize', '10'], ['skip_ignore', '1'], ['custom_alarm_type', '1'], ['custom_subject_type', '2'], ['alarm_status', '1'], ['appid', '1'], ['_bid', 'ffa_order'], ['aid', '4272'],
    ]);
    assert.equal(Number(kurl.searchParams.get('end_time')) - Number(kurl.searchParams.get('start_time')), 30 * DAY - 1, '30 whole days: 00:00:00 of the first to 23:59:59 of the last');
    assert.deepEqual(k.json().filter, { status: 1, days: 30, includeIgnored: false, kind: 'sku-stock', sources: null, reasons: null, window: k.json().filter.window });
    // without a kind the page joins the two lists (商家 = 5 adds 全店商品 4, 全店SKU 3 and 自定义 0 in front and drops itself)
    const noKind = recordsPlatform(fresh());
    const r = await runCli(['fxg', 'stock-alarm-records', '--status', '1', '--source', 'merchant,industry', '--reason', 'trade,backend', '--days', '30'], noKind, COMMANDS);
    assert.equal(r.code, 0, r.err);
    const url = new URL(noKind.requests[0].url);
    assert.deepEqual([...url.searchParams.keys()], ['page', 'pageSize', 'skip_ignore', 'alarm_status', 'start_time', 'end_time', 'setting_source_list', 'appear_reason_list', 'appid', '_bid', 'aid']);
    assert.deepEqual([...url.searchParams.entries()].filter(([key]) => !['start_time', 'end_time'].includes(key)), [
        ['page', '0'], ['pageSize', '10'], ['skip_ignore', '1'], ['alarm_status', '1'], ['setting_source_list', '4,3,0,1'], ['appear_reason_list', 'trade,backend'], ['appid', '1'], ['_bid', 'ffa_order'], ['aid', '4272'],
    ]);
    assert.deepEqual(r.json().filter, { status: 1, days: 30, includeIgnored: false, kind: null, sources: ['merchant', 'industry'], reasons: ['trade', 'backend'], window: r.json().filter.window });
    assert.match(r.json().filter.window.from, /^\d{4}-\d{2}-\d{2} 00:00:00$/);
    assert.match(r.json().filter.window.to, /^\d{4}-\d{2}-\d{2} 23:59:59$/);
    assert.deepEqual(ids(r), ['6000000000000001'], 'the one record of the fake list that is in alarm, from the shop\'s own rules (0 -> 商家), for a trade, within 30 days');
});

test('--kind together with --source or --reason is refused before anything is sent: the page\'s own request builder returns before it joins those lists when a kind is chosen, so that request form has never been observed (third-round finding)', async () => {
    for (const [argv, named] of [
        [['--kind', 'product-stock', '--source', 'merchant'], /--kind cannot be combined with --source:/],
        [['--kind', 'sku-stock', '--reason', 'trade'], /--kind cannot be combined with --reason:/],
        [['--kind', 'sku-sold-out', '--source', 'industry', '--reason', 'backend', '--days', 'all'], /--kind cannot be combined with --source or --reason:/],
        [['--kind', 'product-shortage-rate', '--status', '1', '--days', '30', '--source', 'merchant,platform'], /--kind cannot be combined with --source:/],
    ]) {
        const p = recordsPlatform(fresh());
        const r = await runCli(['fxg', 'stock-alarm-records', ...argv], p, COMMANDS);
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.match(r.err, named);
        assert.match(r.err, /the page's own request builder returns before it joins the 规则来源 \/ 预警命中原因 choices/);
        assert.match(r.err, /Run them apart/);
        assert.equal(p.requests.length, 0, 'nothing was sent');
        assert.equal(p.made, 0, 'no transport was made');
    }
    // each of them alone, and the kind with the status / window / ignored switch, is the page\'s own form and runs
    for (const argv of [['--kind', 'product-stock'], ['--source', 'merchant'], ['--reason', 'trade'], ['--source', 'industry', '--reason', 'backend'], ['--kind', 'sku-stock', '--status', '2', '--days', '30', '--include-ignored']]) {
        const p = recordsPlatform(fresh());
        const r = await runCli(['fxg', 'stock-alarm-records', ...argv], p, COMMANDS);
        assert.equal(r.code, 0, `${argv.join(' ')}: ${r.err}`);
    }
    // the filter reader says the same to a caller of readFilter
    assert.throws(() => readFilter({ kind: 'product-stock', source: 'merchant' }), /--kind cannot be combined with --source/);
    assert.throws(() => readFilter({ kind: 'product-stock', reason: 'trade' }), /--kind cannot be combined with --reason/);
});

test('the four kinds are the page\'s eV: 1 -> type 1 / subject 1, 2 -> 1 / 2, 3 -> 2 / 2, 4 -> 3 / 1', () => {
    assert.deepEqual(KINDS, {
        'product-stock': { custom_alarm_type: '1', custom_subject_type: '1' },
        'sku-stock': { custom_alarm_type: '1', custom_subject_type: '2' },
        'sku-sold-out': { custom_alarm_type: '2', custom_subject_type: '2' },
        'product-shortage-rate': { custom_alarm_type: '3', custom_subject_type: '1' },
    });
    for (const [kind, want] of Object.entries(KINDS)) {
        const filter = readFilter({ kind, days: 'all', 'include-ignored': true });
        const q = new URL(recordsRequest(SITES.fxg, { page: 0, pageSize: 10, filter }).url).searchParams;
        assert.deepEqual([q.get('custom_alarm_type'), q.get('custom_subject_type')], [want.custom_alarm_type, want.custom_subject_type], kind);
    }
});

test('sourceListText: 商家 (merchant) adds 全店商品 4, 全店SKU 3 and 自定义 0 in front of the other choices and drops itself; the others are their own numbers, in the order given', () => {
    assert.equal(sourceListText(['merchant']), '4,3,0');
    assert.equal(sourceListText(['merchant', 'industry']), '4,3,0,1');
    assert.equal(sourceListText(['industry', 'merchant']), '4,3,0,1');
    assert.equal(sourceListText(['platform', 'industry']), '2,1');
    assert.equal(sourceListText(['industry']), '1');
    assert.equal(sourceListText(['merchant', 'platform', 'industry']), '4,3,0,2,1');
});

test('alarmWindow: from 00:00:00 of the day n-1 days back to 23:59:59 today, Beijing time; the day changes at Beijing midnight', () => {
    const at = (iso) => Date.parse(iso);
    const w = alarmWindow(7, at('2026-09-29T04:00:00Z')); // Beijing 2026-09-29 12:00:00
    assert.equal(w.start, Date.parse('2026-09-23T00:00:00+08:00') / 1000);
    assert.equal(w.end, Date.parse('2026-09-29T23:59:59+08:00') / 1000);
    assert.equal(alarmWindow(30, at('2026-09-29T04:00:00Z')).start, Date.parse('2026-08-31T00:00:00+08:00') / 1000);
    assert.equal(alarmWindow(1, at('2026-09-29T04:00:00Z')).start, Date.parse('2026-09-29T00:00:00+08:00') / 1000, 'one day is today');
    assert.equal(alarmWindow(7, at('2026-09-29T15:59:59Z')).end, Date.parse('2026-09-29T23:59:59+08:00') / 1000, 'Beijing 23:59:59 is still the 29th');
    assert.equal(alarmWindow(7, at('2026-09-29T16:00:00Z')).end, Date.parse('2026-09-30T23:59:59+08:00') / 1000, 'Beijing midnight is the 30th');
    assert.equal(alarmWindow(7, at('2026-09-28T16:30:00Z')).start, Date.parse('2026-09-23T00:00:00+08:00') / 1000, 'Beijing 00:30 on the 29th');
    assert.equal(w.end - w.start, 7 * DAY - 1);
});

test('projection: the record, its kind / subject / state as names, ignore state, product and SKU, threshold, loss, source and reason, the time in Beijing time — nothing else of the row', async () => {
    const rows = initial();
    const p = recordsPlatform(fresh({ records: rows }));
    const r = await runCli(['fxg', 'stock-alarm-records', '--page-size', '20'], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.site, 'fxg');
    assert.equal(res.command, 'stock-alarm-records');
    assert.equal(res.total, 3, 'the ignored record is not in the default list, the old one is outside the window — 3 remain');
    assert.equal(res.complete, true);
    assert.deepEqual(res.rows, [
        {
            alarmRecordId: '6000000000000001', kind: 'stock', alarmType: 1, subject: 'product', status: 1, statusName: 'in-alarm', ignored: false, ignoreReason: null,
            productId: P1, productName: '测试商品甲', skuId: null, threshold: '100', lossGmv: 1234.5, settingSource: 0, sourceName: 'merchant', appearReason: 'trade',
            appearTime: beijingTime(rows[0].alarm_appear_time), actions: ['ignore', 'replenish'],
        },
        {
            alarmRecordId: '6000000000000002', kind: 'stock', alarmType: 1, subject: 'sku', status: 2, statusName: 'cleared', ignored: false, ignoreReason: null,
            productId: P1, productName: '测试商品甲', skuId: S11, threshold: '20', lossGmv: null, settingSource: 3, sourceName: 'merchant', appearReason: 'trade_reverse',
            appearTime: beijingTime(rows[1].alarm_appear_time), actions: ['ignore'],
        },
        {
            alarmRecordId: '6000000000000004', kind: 'shortage-rate', alarmType: 3, subject: 'product', status: 3, statusName: 'void', ignored: false, ignoreReason: null,
            productId: P3, productName: '测试商品丙', skuId: null, threshold: '5.5', lossGmv: 0, settingSource: 1, sourceName: 'industry', appearReason: 'modify_threshold',
            appearTime: beijingTime(rows[3].alarm_appear_time), actions: [],
        },
    ]);
    assert.match(res.rows[0].appearTime, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    closedAll(p);
});

test('an ignored record (with --include-ignored) shows its reason; a sold-out record has no threshold; a platform-sourced record is named platform; a SKU id sent as a number reads as its digits; the loss keeps the type the platform sent', async () => {
    const p = recordsPlatform(fresh());
    const r = await runCli(['fxg', 'stock-alarm-records', '--include-ignored', '--days', '30', '--page-size', '20'], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    const c = r.json().rows.find((x) => x.alarmRecordId === '6000000000000003');
    assert.deepEqual([c.kind, c.subject, c.ignored, c.ignoreReason, c.threshold, c.lossGmv, c.settingSource, c.sourceName, c.appearReason, c.skuId, c.actions],
        ['sold-out', 'sku', true, '商品不再销售', null, '88.00', 2, 'platform', 'backend', String(S21), ['show_ignore_reason']]);
    assert.equal(r.json().returned, 4);
    assert.equal(r.json().rows.find((x) => x.alarmRecordId === '6000000000000002').alarmRecordId, '6000000000000002', 'an id sent as a number is shown as digits');
});

test('the filters narrow the fake list as the page\'s would: state, kind, source, reason, the 7-day window', async () => {
    const run = async (...argv) => ids(await runCli(['fxg', 'stock-alarm-records', '--page-size', '20', ...argv], recordsPlatform(fresh()), COMMANDS));
    assert.deepEqual(await run('--status', '1'), ['6000000000000001']);
    assert.deepEqual(await run('--status', '2'), ['6000000000000002']);
    assert.deepEqual(await run('--status', '3'), ['6000000000000004']);
    assert.deepEqual(await run('--kind', 'product-shortage-rate'), ['6000000000000004']);
    assert.deepEqual(await run('--kind', 'sku-stock'), ['6000000000000002']);
    assert.deepEqual(await run('--kind', 'sku-sold-out'), [], 'the only sold-out record is ignored and outside the window');
    assert.deepEqual(await run('--kind', 'sku-sold-out', '--include-ignored', '--days', '30'), ['6000000000000003']);
    assert.deepEqual(await run('--source', 'industry'), ['6000000000000004']);
    assert.deepEqual(await run('--source', 'merchant'), ['6000000000000001', '6000000000000002']);
    assert.deepEqual(await run('--source', 'platform', '--days', 'all', '--include-ignored'), ['6000000000000003']);
    assert.deepEqual(await run('--reason', 'trade_reverse'), ['6000000000000002']);
    assert.deepEqual(await run('--reason', 'trade,modify_threshold'), ['6000000000000001', '6000000000000004']);
});

test('--raw keeps the platform\'s whole row (its shape is checked all the same)', async () => {
    const rows = initial();
    const r = await runCli(['fxg', 'stock-alarm-records', '--raw', '--days', 'all', '--include-ignored', '--page-size', '20'], recordsPlatform(fresh({ records: rows })), COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows, rows);
    const bad = recordsPlatform(fresh({ answer: () => ({ code: 0, data: {}, total: 0 }) }));
    const b = await runCli(['fxg', 'stock-alarm-records', '--raw'], bad, COMMANDS);
    assert.equal(b.code, 1);
    assert.match(b.err, /\[SCHEMA_MISMATCH\]/);
});

test('paging: several pages of the page\'s own sizes, the total, --limit, --max-pages; a repeated first row (the list shifted) is not a complete read', async () => {
    const base = initial();
    const many = Array.from({ length: 5 }, (_, i) => ({ ...base[0], alarm_record_id: `700000000000000${i}`, alarm_appear_time: nowSeconds() - i * 60 }));
    const p = recordsPlatform(fresh({ records: many }));
    const r = await runCli(['fxg', 'stock-alarm-records', '--page-size', '2'], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.requests.map((x) => new URL(x.url).searchParams.get('page')), ['0', '1', '2']);
    assert.deepEqual([r.json().returned, r.json().total, r.json().complete, r.json().pages], [5, 5, true, 3]);
    const limited = recordsPlatform(fresh({ records: many }));
    const l = await runCli(['fxg', 'stock-alarm-records', '--page-size', '2', '--limit', '3'], limited, COMMANDS);
    assert.deepEqual([l.json().returned, l.json().complete, limited.requests.length], [3, false, 2]);
    const capped = recordsPlatform(fresh({ records: many }));
    const c = await runCli(['fxg', 'stock-alarm-records', '--page-size', '2', '--max-pages', '1'], capped, COMMANDS);
    assert.deepEqual([c.json().returned, c.json().complete, capped.requests.length], [2, false, 1]);
    const shifted = recordsPlatform(fresh({ answer: (rows, url) => {
        const page = Number(url.searchParams.get('page'));
        return { code: 0, msg: 'success', data: page === 0 ? many.slice(0, 2) : [many[1]], total: 3 };
    } }));
    const s = await runCli(['fxg', 'stock-alarm-records', '--page-size', '2'], shifted, COMMANDS);
    assert.equal(s.code, 0, s.err);
    assert.equal(s.json().complete, false);
    assert.deepEqual(s.json().duplicateIds, ['7000000000000001']);
});

test('a legitimate empty answer (no record matches) is an empty list with total 0, exit 0 — not a schema problem', async () => {
    const p = recordsPlatform(fresh({ records: [] }));
    const r = await runCli(['fxg', 'stock-alarm-records'], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([r.json().rows, r.json().total, r.json().returned, r.json().complete], [[], 0, 0, true]);
    closedAll(p);
});

test('optional fields may be missing or null (the row is still shown, with null); an unknown alarm type / state / subject / source keeps its number and has no name', async () => {
    const minimal = { alarm_record_id: '6000000000000009', product_info: { product_id: P1 }, custom_alarm_type: 9, alarm_status: 7 };
    const p = recordsPlatform(fresh({ answer: () => ({
        code: 0, msg: 'success', total: 4,
        data: [
            minimal,
            { ...minimal, alarm_record_id: '6000000000000010', custom_subject_type: 5, setting_source: 8, sku_info: { sku_id: '' }, ignored: null, loss_gmv: '', custom_alarm_threshold: '', actions: null },
            { ...minimal, alarm_record_id: '6000000000000011', sku_info: { sku_id: 0 }, ignore_reason: null, appear_reason: null, alarm_appear_time: null },
            { ...minimal, alarm_record_id: '6000000000000012', sku_info: null, product_info: { product_id: P1, product_name: null }, alarm_appear_time: 0 },
        ],
    }) }));
    const r = await runCli(['fxg', 'stock-alarm-records'], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows[0], {
        alarmRecordId: '6000000000000009', kind: null, alarmType: 9, subject: null, status: 7, statusName: null, ignored: false, ignoreReason: null, productId: P1, productName: null, skuId: null,
        threshold: null, lossGmv: null, settingSource: null, sourceName: null, appearReason: null, appearTime: null, actions: null,
    });
    assert.deepEqual([r.json().rows[1].subject, r.json().rows[1].settingSource, r.json().rows[1].sourceName, r.json().rows[1].skuId, r.json().rows[1].ignored], [null, 8, null, null, false]);
    assert.equal(r.json().rows[2].skuId, null, 'a falsy sku_id (0) is a product record');
    assert.deepEqual([r.json().rows[2].ignoreReason, r.json().rows[2].appearReason, r.json().rows[2].appearTime], [null, null, null]);
    assert.deepEqual([r.json().rows[3].skuId, r.json().rows[3].productName, r.json().rows[3].appearTime], [null, null, beijingTime(0)], 'sku_info null; an appear time of 0 has no date');
});

test('an answer that does not fit the contract is SCHEMA_MISMATCH (exit 1) — a changed answer never reads as "no alarms"', async () => {
    const good = initial()[0];
    const withRow = (over) => ({ code: 0, msg: 'success', data: [{ ...good, ...over }], total: 1 });
    const cases = {
        'no data': [{ code: 0, msg: 'success', total: 0 }, /"data" is missing, not a list/],
        'data is an object': [{ code: 0, msg: 'success', data: {}, total: 0 }, /"data" is an object, not a list/],
        'no total': [{ code: 0, msg: 'success', data: [] }, /"total" is missing/],
        'a total that is not a count': [{ code: 0, msg: 'success', data: [], total: 'many' }, /"total" is a string \("many"\)/],
        'a row without an id': [withRow({ alarm_record_id: undefined }), /row 0 of "data" has no alarm_record_id/],
        'a null row': [{ code: 0, msg: 'success', data: [null], total: 1 }, /row 0 of "data" has no alarm_record_id/],
        'an id that is a fraction': [withRow({ alarm_record_id: 1.5 }), /alarm_record_id is a number \(not a usable id\)/],
        'an id above 2^53': [withRow({ alarm_record_id: 9007199254740993 }), /alarm_record_id is a number \(not a usable id\)/],
        'an id that is not digits': [withRow({ alarm_record_id: 'abc' }), /alarm_record_id is a string \(not a usable id\)/],
        'no product_info': [withRow({ product_info: undefined }), /"product_info" is missing, not an object/],
        'product_info is a list': [withRow({ product_info: [] }), /"product_info" is a list, not an object/],
        'a product id that is a number': [withRow({ product_info: { product_id: 2000000000000000201 } }), /product_info.product_id is a number, not a digit string/],
        'a product id that is not digits': [withRow({ product_info: { product_id: 'abc' } }), /product_info.product_id is a string, not a digit string/],
        'a product id with a leading zero': [withRow({ product_info: { product_id: '0123' } }), /product_info.product_id is a string, not a digit string/],
        'a product name that is a number': [withRow({ product_info: { product_id: P1, product_name: 7 } }), /product_info.product_name is a number, not text/],
        'no alarm type': [withRow({ custom_alarm_type: undefined }), /custom_alarm_type is missing, not a whole number/],
        'an alarm type that is text': [withRow({ custom_alarm_type: '1' }), /custom_alarm_type is a string, not a whole number/],
        'no state': [withRow({ alarm_status: undefined }), /alarm_status is missing, not a whole number/],
        'a state that is a fraction': [withRow({ alarm_status: 1.5 }), /alarm_status is a number, not a whole number/],
        'a subject that is text': [withRow({ custom_subject_type: '1' }), /custom_subject_type is a string, not a whole number/],
        'ignored that is text': [withRow({ ignored: 'yes' }), /ignored is a string, not true or false/],
        'an ignore reason that is a number': [withRow({ ignore_reason: 5 }), /ignore_reason is a number, not text/],
        'sku_info that is a list': [withRow({ sku_info: [] }), /"sku_info" is a list, not an object/],
        'a sku id that is a fraction': [withRow({ sku_info: { sku_id: 1.5 } }), /sku_info.sku_id is a number \(not a usable id\)/],
        'a threshold that is not a number': [withRow({ custom_alarm_threshold: 'a lot' }), /custom_alarm_threshold is a string, not a plain non-negative number/],
        'a negative threshold': [withRow({ custom_alarm_threshold: -5 }), /custom_alarm_threshold is a number, not a plain non-negative number/],
        'a loss that is text': [withRow({ loss_gmv: 'lots' }), /loss_gmv is a string, not a number the page can print/],
        'a loss that is a boolean': [withRow({ loss_gmv: true }), /loss_gmv is a boolean, not a number the page can print/],
        'a loss that is a list': [withRow({ loss_gmv: [1] }), /loss_gmv is a list, not a number the page can print/],
        'a source that is text': [withRow({ setting_source: '0' }), /setting_source is a string, not a whole number/],
        'a reason that is a number': [withRow({ appear_reason: 3 }), /appear_reason is a number, not text/],
        'a time that is text': [withRow({ alarm_appear_time: '1700000000' }), /alarm_appear_time is a string, not unix seconds/],
        'a negative time': [withRow({ alarm_appear_time: -5 }), /alarm_appear_time is a number, not unix seconds/],
        'a fractional time': [withRow({ alarm_appear_time: 1.5 }), /alarm_appear_time is a number, not unix seconds/],
        'actions that is a string': [withRow({ actions: 'ignore' }), /actions is a string, not a list of text/],
        'an action that is a number': [withRow({ actions: ['ignore', 7] }), /actions is a list, not a list of text/],
    };
    for (const [label, [answer, pattern]] of Object.entries(cases)) {
        const p = recordsPlatform(fresh({ answer: () => answer }));
        const r = await runCli(['fxg', 'stock-alarm-records'], p, COMMANDS);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.match(r.err, pattern, label);
        assert.equal(r.out, '', `${label}: no result is printed for an answer that is not understood`);
        closedAll(p);
    }
});

test('the platform\'s own error passes through with its code and words (exit 1); a login answer is 77; a wall is 76 — each with the transport closed and nothing after the wall', async () => {
    const refused = recordsPlatform(fresh({ answer: () => ({ code: 500, msg: '查询失败' }) }));
    const r = await runCli(['fxg', 'stock-alarm-records'], refused, COMMANDS);
    assert.equal(r.code, 1);
    assert.match(r.err, /\[PLATFORM_ERROR\].*code 500.*查询失败/);
    closedAll(refused);
    const login = makePlatform(({ url }) => answered(url.href, LOGIN_ANSWER));
    const l = await runCli(['fxg', 'stock-alarm-records'], login, COMMANDS);
    assert.equal(l.code, 77);
    closedAll(login);
    let n = 0;
    const wall = makePlatform(({ url }) => { n += 1; return n === 2 ? answered(url.href, {}, { status: 429 }) : answered(url.href, { code: 0, msg: 'success', data: initial().slice(0, 2), total: 9 }); });
    const w = await runCli(['fxg', 'stock-alarm-records', '--page-size', '2'], wall, COMMANDS);
    assert.equal(w.code, 76);
    assert.equal(wall.requests.length, 2, 'no page after the wall');
    closedAll(wall);
});

test('usage errors come before anything is opened or sent (and before a transport is made): every option, the paging options, unknown flags', async () => {
    const cases = [
        ['--status', '0'], ['--status', '4'], ['--status', ''], ['--status', 'in-alarm'], ['--status', '1,2'],
        ['--days', '5'], ['--days', '0'], ['--days', ''], ['--days', 'ALL'], ['--days', '7,30'],
        ['--kind', 'bogus'], ['--kind', ''], ['--kind', 'constructor'], ['--kind', '__proto__'], ['--kind', 'toString'], ['--kind', 'hasOwnProperty'],
        ['--source', 'bogus'], ['--source', ''], ['--source', 'merchant,'], ['--source', 'merchant,merchant'], ['--source', 'constructor'], ['--source', 'Merchant'], ['--source', '5'],
        ['--reason', 'bogus'], ['--reason', ''], ['--reason', 'trade,trade'], ['--reason', 'trade-reverse'], ['--reason', '__proto__'], ['--reason', 'trade,'],
        ['--page-size', '21'], ['--page-size', '0'], ['--page-size', 'abc'], ['--limit', '0'], ['--max-pages', '-1'],
        ['--product-id', '1'], ['--bogus'], ['--session-file', '/x'], ['--transport', 'ftp'],
    ];
    for (const argv of cases) {
        const p = recordsPlatform(fresh());
        const r = await runCli(['fxg', 'stock-alarm-records', ...argv], p, COMMANDS);
        assert.equal(r.code, 2, `${argv.join(' ').slice(0, 100)}: ${r.err}`);
        assert.equal(p.requests.length, 0, argv.join(' ').slice(0, 100));
        assert.equal(p.made, 0, `no transport was made: ${argv.join(' ').slice(0, 100)}`);
    }
});

test('helpers: parseRecordRow keeps the raw row, recordsPage checks envelope and rows, recordRow names what it knows, readFilter defaults', () => {
    const rows = initial();
    const parsed = parseRecordRow(rows[1], 'x', 'row');
    assert.equal(parsed.row, rows[1]);
    assert.equal(parsed.alarmRecordId, '6000000000000002');
    assert.equal(parsed.skuId, S11);
    const page = recordsPage({ code: 0, data: rows, total: 4 });
    assert.equal(page.list.length, 4);
    assert.equal(page.total, 4);
    assert.equal(recordRow(page.list[2]).sourceName, 'platform');
    assert.equal(recordRow({ ...page.list[0], source: 5 }).sourceName, 'merchant');
    assert.equal(recordRow({ ...page.list[0], source: 4 }).sourceName, 'merchant');
    assert.equal(recordRow({ ...page.list[0], source: 9 }).sourceName, null);
    assert.equal(recordRow({ ...page.list[0], alarmType: 2 }).kind, 'sold-out');
    assert.equal(recordRow({ ...page.list[0], alarmType: 4 }).kind, null);
    assert.equal(recordRow({ ...page.list[0], subject: 2 }).subject, 'sku');
    assert.equal(recordRow({ ...page.list[0], subject: 3 }).subject, null);
    assert.equal(recordRow({ ...page.list[0], status: 2 }).statusName, 'cleared');
    const d = readFilter({}, Date.parse('2026-09-29T04:00:00Z'));
    assert.deepEqual([d.status, d.days, d.includeIgnored, d.kind, d.sources, d.reasons], [null, 7, false, null, null, null]);
    assert.deepEqual(d.window, alarmWindow(7, Date.parse('2026-09-29T04:00:00Z')));
    assert.equal(readFilter({ days: 'all' }).window, null);
    assert.equal(readFilter({ days: '30' }).days, 30);
});

test('over HTTP: the same request through fetch (with the session\'s cookies), the same projection — and a 200 with a 0-byte body is SCHEMA_MISMATCH with exactly ONE request (no retry)', async () => {
    const file = sessionAt(['fxg']);
    const fetch = fakeFetch(() => ({ code: 0, msg: 'success', data: [initial()[0]], total: 1 }));
    const r = await httpRun(['fxg', 'stock-alarm-records', '--status', '1', '--days', 'all', '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    assert.equal(fetch.calls.length, 1);
    assert.equal(fetch.calls[0].method, 'GET');
    assert.equal(fetch.calls[0].url, `${BASE}?page=0&pageSize=10&skip_ignore=1&alarm_status=1&${COMMON}`);
    assert.equal(fetch.calls[0].headers.cookie, 'sessionid=FAKE-SESSION-VALUE; csrf_session_id=FAKE-CSRF-VALUE');
    assert.equal(r.json().rows[0].alarmRecordId, '6000000000000001');
    assert.equal(r.json().transport.kind, 'http');
    assert.doesNotMatch(r.out + r.err, /FAKE-SESSION-VALUE|FAKE-CSRF-VALUE/);
    const empty = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const e = await httpRun(['fxg', 'stock-alarm-records', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(e.code, 1);
    assert.match(e.err, /\[SCHEMA_MISMATCH\].*the answer is not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(empty.calls.length, 1, 'never retried');
});

test('help: says what it is, the endpoint, every option, the units, that an empty list is real, the evidence grade and that the HTTP form is unverified', () => {
    assert.match(stockAlarmRecords.help.split('\n')[0], /^dy fxg stock-alarm-records — .* \(read only\)$/);
    const text = stockAlarmRecords.help.replace(/\s+/g, ' ');
    for (const word of ['GET /stock/alarm/custom_record_list', '--status <1|2|3>', '--days <7|30|all>', '--include-ignored', '--kind <kind>', 'product-stock, sku-stock, sku-sold-out or product-shortage-rate', '--source <a,b,…>',
        '--reason <a,b,…>', 'trade_reverse', 'at most 20', 'yuan as the platform sent it', 'An empty result is a real empty list', 'Evidence grade B', 'The HTTP form is unverified']) {
        assert.ok(text.includes(word), word);
    }
    // the combination the page never sends as this command would: said next to each option and once in full
    for (const word of ['Not together with --source or --reason (see below)', 'Not together with --kind', '--kind with --source or --reason is refused (exit 2, nothing sent)',
        'its own request builder returns before it joins the 规则来源 / 预警命中原因 choices', 'so no request form of that combination has been observed', 'Run them apart']) {
        assert.ok(text.includes(word), word);
    }
});

/** A platform that ignores every filter and answers all four records (what a platform that renamed the filters would do). */
const ignoringFilters = (records = initial()) => recordsPlatform(fresh({ answer: () => ({ code: 0, msg: 'success', data: records, total: records.length }) }));
const IGNORED = 'ignored records (left out unless --include-ignored)';
const unmatchedOf = async (argv, platform = ignoringFilters()) => {
    const r = await runCli(['fxg', 'stock-alarm-records', ...argv], platform, COMMANDS);
    assert.equal(r.code, 0, r.err);
    return r;
};

test('the filters with an exact meaning are held against the rows that come back: a platform that ignores --status / --kind / --reason / --source / the ignored-records default answers more than was asked — the rows are kept, unmatchedRows names the ones that do not belong, complete is false and a note says so', async () => {
    // --status 2 (and the default that leaves ignored records out): of the four records only the second is cleared and not ignored
    const status = await unmatchedOf(['--status', '2']);
    assert.equal(status.json().returned, 4, 'the platform\'s rows are kept as they are');
    assert.equal(status.json().complete, false);
    assert.deepEqual(status.json().unmatchedRows, {
        count: 3, of: 4, byFilter: { '--status': 3, [IGNORED]: 1 }, ids: ['6000000000000001', '6000000000000003', '6000000000000004'],
    });
    assert.equal(status.json().filter.status, 2, 'the filter is still echoed as it was asked');
    assert.match(status.err, /note: 3 of the 4 returned row\(s\) do not belong to the filter that was asked for \(--status, ignored records \(left out unless --include-ignored\)\): the platform may not have honoured it/);
    // the default alone: the ignored record is the one that does not belong
    const dflt = await unmatchedOf([]);
    assert.deepEqual(dflt.json().unmatchedRows, { count: 1, of: 4, byFilter: { [IGNORED]: 1 }, ids: ['6000000000000003'] });
    // --kind: type AND subject
    const kind = await unmatchedOf(['--kind', 'sku-stock', '--include-ignored']);
    assert.deepEqual(kind.json().unmatchedRows, { count: 3, of: 4, byFilter: { '--kind': 3 }, ids: ['6000000000000001', '6000000000000003', '6000000000000004'] });
    const shortage = await unmatchedOf(['--kind', 'product-shortage-rate', '--include-ignored']);
    assert.deepEqual(shortage.json().unmatchedRows.ids, ['6000000000000001', '6000000000000002', '6000000000000003'], 'only the shortage-rate record of the product belongs');
    // --reason and --source (商家 is three of the platform\'s own source numbers)
    const reason = await unmatchedOf(['--reason', 'trade', '--include-ignored']);
    assert.deepEqual(reason.json().unmatchedRows, { count: 3, of: 4, byFilter: { '--reason': 3 }, ids: ['6000000000000002', '6000000000000003', '6000000000000004'] });
    const source = await unmatchedOf(['--source', 'merchant', '--include-ignored']);
    assert.deepEqual(source.json().unmatchedRows, { count: 2, of: 4, byFilter: { '--source': 2 }, ids: ['6000000000000003', '6000000000000004'] });
    const both = await unmatchedOf(['--source', 'merchant,platform', '--reason', 'trade,backend', '--include-ignored']);
    assert.deepEqual(both.json().unmatchedRows, { count: 2, of: 4, byFilter: { '--reason': 2, '--source': 1 }, ids: ['6000000000000002', '6000000000000004'] });
    // --raw is held to the same: the platform\'s whole rows, the same report
    const raw = await unmatchedOf(['--status', '2', '--raw']);
    assert.equal(raw.json().unmatchedRows.count, 3);
    assert.equal(raw.json().rows.length, 4);
});

test('what is not held against the rows: the time window (what the platform measures it on is not established), and a row that lacks the field a filter is about; an honest platform\'s answers stay clean', async () => {
    // --include-ignored and the default 7-day window: the record from ten days ago is in the answer and is NOT called unmatched
    const window = await unmatchedOf(['--include-ignored']);
    assert.equal(window.json().unmatchedRows, undefined);
    assert.equal(window.json().complete, true);
    assert.equal(window.json().returned, 4);
    assert.match(stockAlarmRecords.help.replace(/\s+/g, ' '), /The time window is the platform's and is not re-checked here/);
    // records that carry no appear_reason, no setting_source and no custom_subject_type cannot be shown not to belong to those filters (the alarm type still can)
    const bare = [{ alarm_record_id: '6000000000000009', product_info: { product_id: P1 }, custom_alarm_type: 1, alarm_status: 1, ignored: false }];
    const lacking = await unmatchedOf(['--reason', 'backend', '--source', 'platform', '--include-ignored'], ignoringFilters(bare));
    assert.equal(lacking.json().unmatchedRows, undefined);
    const noSubject = await unmatchedOf(['--kind', 'product-stock', '--include-ignored'], ignoringFilters(bare));
    assert.equal(noSubject.json().unmatchedRows, undefined, 'the type matches and the subject is not there to be held against --kind');
    const wrongType = await unmatchedOf(['--kind', 'sku-sold-out', '--include-ignored'], ignoringFilters(bare));
    assert.equal(wrongType.json().unmatchedRows.count, 1, 'a record of another alarm type is not a sold-out record');
    for (const argv of [[], ['--status', '1'], ['--status', '2'], ['--kind', 'sku-stock'], ['--reason', 'trade,trade_reverse'], ['--source', 'merchant'], ['--include-ignored'], ['--days', 'all', '--include-ignored'],
        ['--source', 'platform', '--include-ignored'], ['--kind', 'sku-sold-out', '--days', '30', '--include-ignored']]) {
        const r = await unmatchedOf(argv, recordsPlatform(fresh()));
        assert.equal('unmatchedRows' in r.json(), false, argv.join(' '));
        assert.equal(r.json().complete, true, argv.join(' '));
        assert.doesNotMatch(r.err, /do not belong to the filter/);
    }
});
