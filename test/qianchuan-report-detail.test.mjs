import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as reportDetail from '../src/commands/qianchuan/report-detail.mjs';
import { VIEWS, detailBody, detailWindow } from '../src/commands/qianchuan/report-detail.mjs';
import {
    CONTEXT, NOW, assertClosed, assertRefusedEarly, fakeTransport, pathOf, queryOf, raw, runWith,
} from './qianchuan-report-helpers.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';

// `qianchuan report-detail` (QC-15): audience and material views of the 数据概览 page. The audience answers are CAPTURED (9 and 43 rows; structure only) — the answers below have that
// structure with made-up values; material-video was captured EMPTY only. Every dimension text and number is made up and each cell has its own value.

const COMMANDS = { qianchuan: { 'report-detail': reportDetail } };
const STAT = '/ad/api/data/v1/common/statQuery';
const A = CONTEXT.aavid;
const dim = (value, text = value) => ({ Value: value, ValueStr: text });
const cell = (value, text = String(value)) => ({ Value: value, ValueStr: text });
const stats = (sd) => ({ status_code: 0, message: 'success', data: { StatsData: sd } });

const EIGHT = [
    { Dimensions: { eight_audience: dim('101', '测试人群甲') }, Metrics: { show_cnt: cell(9000), show_convert_tgi: cell(131.5) }, Fields: {} },
    { Dimensions: { eight_audience: dim('102', '测试人群乙') }, Metrics: { show_cnt: cell(4500), show_convert_tgi: cell(87) }, Fields: {} },
    { Dimensions: { eight_audience: dim('103', '测试人群丙') }, Metrics: { show_cnt: cell(300), show_convert_tgi: cell(0) }, Fields: {} },
];
const eightAnswer = (rows = EIGHT, total = rows.length) => stats({ Rows: rows, Totals: { show_cnt: cell(14760), show_convert_tgi: cell(100.25) }, TotalCount: String(total) });
const run = (argv, fake, opts = {}) => runWith(['qianchuan', 'report-detail', ...argv], fake, COMMANDS, { now: NOW, ...opts });

test('audience-eight: the request is the page\'s captured one — the reqFrom tag, the captured body in the captured key order, the window of the last 7 days ending yesterday; no refer, no CruxHints', async () => {
    const fake = fakeTransport(() => eightAnswer());
    const r = await run(['--view', 'audience-eight'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    const req = fake.sent[0];
    assert.equal(req.method, 'POST');
    assert.equal(pathOf(req), STAT);
    assert.deepEqual([...new URL(req.url).searchParams], [['reqFrom', 'overview_big8'], ['aavid', A], ['gfversion', CONTEXT.gfversion]]);
    const body = JSON.parse(req.body);
    assert.deepEqual(body, {
        DataSetKey: 'crowd_analysis_basic_chart_ad', Dimensions: ['eight_audience'], Metrics: ['show_cnt', 'show_convert_tgi'], StartTime: '2026-09-23 00:00:00', EndTime: '2026-09-29 23:59:59',
        Filters: { ConditionRelationshipType: 1, Conditions: [{ Field: 'pricing_category', Operator: 7, Values: ['2'] }, { Field: 'advertiser_id', Operator: 7, Values: [A] }] },
        OrderBy: [{ Field: 'show_cnt', Type: 2 }], aavid: A,
    });
    assert.deepEqual(Object.keys(body), ['DataSetKey', 'Dimensions', 'Metrics', 'StartTime', 'EndTime', 'Filters', 'OrderBy', 'aavid'], 'the captured key order, the account last');
    assert.equal(Object.hasOwn(body, 'refer'), false);
    assert.equal(Object.hasOwn(body, 'CruxHints'), false);
    assertClosed(fake);
});

test('audience-category and material-video send their own captured filters, ordering and PageParams; --refer is passed through after EndTime; --start / --end move the window', async () => {
    const category = fakeTransport(() => stats({ Totals: { show_cnt: cell(0), show_convert_tgi: cell(0) }, TotalCount: '0' }));
    await run(['--view', 'audience-category', '--start', '2026-09-01', '--end', '2026-09-07', '--refer', 'ecp,1,2,crowd_analysis_basic_chart_ad'], category);
    const body = JSON.parse(category.sent[0].body);
    assert.deepEqual(queryOf(category.sent[0]), { reqFrom: 'overview_category', aavid: A, gfversion: CONTEXT.gfversion });
    assert.deepEqual(body.Dimensions, ['tag_type', 'audience_category', 'category_type']);
    assert.deepEqual(body.Filters.Conditions, [
        { Field: 'category_type', Operator: 7, Values: ['2'] }, { Field: 'tag_type', Operator: 7, Values: ['0'] }, { Field: 'pricing_category', Operator: 7, Values: ['2'] }, { Field: 'advertiser_id', Operator: 7, Values: [A] },
    ]);
    assert.deepEqual([body.StartTime, body.EndTime], ['2026-09-01 00:00:00', '2026-09-07 23:59:59']);
    assert.deepEqual(Object.keys(body), ['DataSetKey', 'Dimensions', 'Metrics', 'StartTime', 'EndTime', 'refer', 'Filters', 'OrderBy', 'aavid']);
    assert.equal(body.refer, 'ecp,1,2,crowd_analysis_basic_chart_ad');
    assert.equal(Object.hasOwn(body, 'CruxHints'), false, 'the padding hint is not sent (the view says so)');
    const material = fakeTransport(() => stats({}));
    await run(['--view', 'material-video'], material);
    const m = JSON.parse(material.sent[0].body);
    assert.equal(queryOf(material.sent[0]).reqFrom, 'overview_video');
    assert.deepEqual(m.Dimensions, ['material_id', 'material_title', 'material_video_url', 'material_video_cover_image']);
    assert.deepEqual(m.Metrics, ['stat_cost']);
    assert.deepEqual(m.Filters.Conditions.map((c) => [c.Field, c.Values]), [['pricing_category', ['2']], ['material_type', ['3']], ['advertiser_id', [A]]]);
    assert.deepEqual(m.OrderBy, [{ Type: 2, Field: 'stat_cost' }]);
    assert.deepEqual(m.PageParams, { Offset: 0, Limit: 3 });
    assert.equal(Object.keys(m).at(-1), 'aavid');
});

test('the projection reads dimension and metric cells from their own places; totals is the platform\'s Totals row; complete needs the platform\'s count and every row', async () => {
    const r = await run(['--view', 'audience-eight'], fakeTransport(() => eightAnswer()));
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual([res.total, res.returned, res.complete, res.empty, res.pages], [3, 3, true, false, 1]);
    assert.deepEqual(res.rows[0], { dimensions: { eight_audience: { value: '101', text: '测试人群甲' } }, metrics: { show_cnt: { value: 9000, text: '9000' }, show_convert_tgi: { value: 131.5, text: '131.5' } } });
    assert.deepEqual(res.rows.map((x) => x.metrics.show_cnt.value), [9000, 4500, 300]);
    assert.equal(res.rows[2].metrics.show_convert_tgi.value, 0, 'a real zero stays 0');
    assert.deepEqual(res.totals, { show_cnt: { value: 14760, text: '14760' }, show_convert_tgi: { value: 100.25, text: '100.25' } });
    assert.deepEqual(res.window, { start: '2026-09-23 00:00:00', end: '2026-09-29 23:59:59' });
    assert.equal(res.evidence, 'rows seen 2026-09-28');
    // the platform says more rows exist than it sent (a top-N view): not complete
    const more = await run(['--view', 'audience-eight'], fakeTransport(() => eightAnswer(EIGHT, 9)));
    assert.deepEqual([more.json().total, more.json().returned, more.json().complete], [9, 3, false]);
    // "-" is the platform's no-value marker: null, never 0
    const dash = await run(['--view', 'audience-eight'], fakeTransport(() => eightAnswer([{ ...EIGHT[0], Metrics: { show_cnt: cell(0, '-'), show_convert_tgi: cell(5) } }])));
    assert.equal(dash.json().rows[0].metrics.show_cnt.value, null);
});

test('the empty forms: TotalCount "0" without rows is a complete empty result; StatsData {} counts nothing (total null, not complete); an EMPTY material top list is the only form ever seen', async () => {
    const zero = await run(['--view', 'audience-eight'], fakeTransport(() => stats({ Totals: { show_cnt: cell(0), show_convert_tgi: cell(0) }, TotalCount: '0' })));
    assert.deepEqual([zero.code, zero.json().rows, zero.json().total, zero.json().complete, zero.json().empty], [0, [], 0, true, true]);
    const none = await run(['--view', 'material-video'], fakeTransport(() => stats({})));
    assert.deepEqual([none.code, none.json().rows, none.json().total, none.json().complete, none.json().empty], [0, [], null, false, true]);
    assert.equal(none.json().evidence, 'empty answer only (2026-09-28)');
    assert.match(none.json().note, /only the EMPTY answer/);
});

test('contract violations are SCHEMA_MISMATCH: rows the count does not allow, a row without its dimensions or metrics, a malformed cell, a missing Totals, two rows with the same key', async () => {
    const good = EIGHT[0];
    const broken = {
        'StatsData missing': { status_code: 0, message: 'ok', data: {} },
        'data missing': { status_code: 0, message: 'ok' },
        'rows missing although the count says more': stats({ Totals: {}, TotalCount: '5' }),
        'rows is an object': stats({ Rows: {}, Totals: {}, TotalCount: '0' }),
        'more rows than the count': stats({ Rows: EIGHT, Totals: { show_cnt: cell(1), show_convert_tgi: cell(1) }, TotalCount: '1' }),
        'TotalCount malformed': stats({ Rows: EIGHT, Totals: { show_cnt: cell(1), show_convert_tgi: cell(1) }, TotalCount: 'lots' }),
        'TotalCount missing with rows': stats({ Rows: EIGHT, Totals: { show_cnt: cell(1), show_convert_tgi: cell(1) } }),
        'Totals missing with rows': stats({ Rows: EIGHT, TotalCount: '3' }),
        'a row is null': stats({ Rows: [null], Totals: { show_cnt: cell(1), show_convert_tgi: cell(1) }, TotalCount: '1' }),
        'Dimensions missing': stats({ Rows: [{ Metrics: good.Metrics }], Totals: { show_cnt: cell(1), show_convert_tgi: cell(1) }, TotalCount: '1' }),
        'a requested dimension is missing': stats({ Rows: [{ Dimensions: {}, Metrics: good.Metrics }], Totals: { show_cnt: cell(1), show_convert_tgi: cell(1) }, TotalCount: '1' }),
        'a dimension cell is text': stats({ Rows: [{ Dimensions: { eight_audience: '101' }, Metrics: good.Metrics }], Totals: { show_cnt: cell(1), show_convert_tgi: cell(1) }, TotalCount: '1' }),
        'a requested metric is missing': stats({ Rows: [{ Dimensions: good.Dimensions, Metrics: { show_cnt: cell(1) } }], Totals: { show_cnt: cell(1), show_convert_tgi: cell(1) }, TotalCount: '1' }),
        'a metric Value is text': stats({ Rows: [{ Dimensions: good.Dimensions, Metrics: { show_cnt: { Value: '9', ValueStr: '9' }, show_convert_tgi: cell(1) } }], Totals: { show_cnt: cell(1), show_convert_tgi: cell(1) }, TotalCount: '1' }),
        'a metric ValueStr is a number': stats({ Rows: [{ Dimensions: good.Dimensions, Metrics: { show_cnt: { Value: 9, ValueStr: 9 }, show_convert_tgi: cell(1) } }], Totals: { show_cnt: cell(1), show_convert_tgi: cell(1) }, TotalCount: '1' }),
        'a Totals metric is missing': stats({ Rows: [good], Totals: { show_cnt: cell(1) }, TotalCount: '1' }),
        'two rows with the same key': stats({ Rows: [good, { ...EIGHT[1], Dimensions: good.Dimensions }], Totals: { show_cnt: cell(1), show_convert_tgi: cell(1) }, TotalCount: '2' }),
    };
    for (const [label, body] of Object.entries(broken)) {
        const fake = fakeTransport(() => body);
        const r = await run(['--view', 'audience-eight'], fake);
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.equal(r.out, '', label);
        assertClosed(fake, label);
    }
});

test('the category view identifies a row by all three of its dimensions: the same category under another tag is another row, the same triple twice is refused', async () => {
    const row = (tag, category, type, shows) => ({
        Dimensions: { tag_type: dim(tag, `标签${tag}`), audience_category: dim(category), category_type: dim(type, `类型${type}`) }, Metrics: { show_cnt: cell(shows), show_convert_tgi: cell(shows / 10) }, Fields: {},
    });
    const totals = { show_cnt: cell(10), show_convert_tgi: cell(1) };
    const ok = await run(['--view', 'audience-category'], fakeTransport(() => stats({ Rows: [row('0', '9001', '2', 50), row('1', '9001', '2', 40)], Totals: totals, TotalCount: '2' })));
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual(ok.json().rows.map((x) => x.dimensions.tag_type.text), ['标签0', '标签1']);
    const dup = await run(['--view', 'audience-category'], fakeTransport(() => stats({ Rows: [row('0', '9001', '2', 50), row('0', '9001', '2', 40)], Totals: totals, TotalCount: '2' })));
    assert.equal(dup.code, 1);
    assert.match(dup.err, /two rows carry the same tag_type \/ audience_category \/ category_type/);
});

test('audience-category: the request leaves out the page\'s CruxHints padding, so its answer may miss zero-impression categories — complete is null (unknown), the evidence says the BODY differs from the capture, and audience-eight keeps its plain reading', async () => {
    const row = (category, shows) => ({
        Dimensions: { tag_type: dim('0', '标签0'), audience_category: dim(category), category_type: dim('2', '类型2') }, Metrics: { show_cnt: cell(shows), show_convert_tgi: cell(shows / 10) }, Fields: {},
    });
    const totals = { show_cnt: cell(90), show_convert_tgi: cell(9) };
    const r = await run(['--view', 'audience-category'], fakeTransport(() => stats({ Rows: [row('9001', 50), row('9002', 40)], Totals: totals, TotalCount: '2' })));
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual([res.total, res.returned, res.empty], [2, 2, false]);
    assert.equal(res.complete, null, 'the count is of THIS request, which lacks the page\'s padding: "complete" would claim every category');
    assert.match(res.evidence, /answer family seen with rows 2026-09-28.*BODY differs.*CruxHints/);
    assert.match(res.note, /complete is null.*categories without impressions may be missing/);
    assert.match(reportDetail.help, /audience-category[^\n]*\[answer family seen with rows[^\n]*BODY differs/);
    assert.match(reportDetail.help, /complete is null for audience-category/);
    // an empty answer of this view is no more complete than a full one: still null
    const empty = await run(['--view', 'audience-category'], fakeTransport(() => stats({ Totals: { show_cnt: cell(0), show_convert_tgi: cell(0) }, TotalCount: '0' })));
    assert.deepEqual([empty.json().complete, empty.json().empty, empty.json().total], [null, true, 0]);
    // the other two views are unchanged
    const eight = await run(['--view', 'audience-eight'], fakeTransport(() => eightAnswer()));
    assert.deepEqual([eight.json().complete, eight.json().evidence], [true, 'rows seen 2026-09-28']);
});

test('the key order inside an OrderBy element is each capture\'s own: { Field, Type } for the two audience views, { Type, Field } for the material view (deepEqual cannot see key order: the text is compared)', () => {
    const order = (name) => JSON.stringify(detailBody(VIEWS[name], { aavid: A, window: { start: 's', end: 'e' } }).OrderBy);
    assert.equal(order('audience-eight'), '[{"Field":"show_cnt","Type":2}]', 'overview_big8');
    assert.equal(order('audience-category'), '[{"Field":"show_cnt","Type":2}]', 'overview_category');
    assert.equal(order('material-video'), '[{"Type":2,"Field":"stat_cost"}]', 'overview_video');
});

test('--raw keeps the platform\'s rows and Totals as sent and still checks the answer', async () => {
    const r = await run(['--view', 'audience-eight', '--raw'], fakeTransport(() => eightAnswer()));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows, EIGHT);
    assert.deepEqual(r.json().totals, { show_cnt: cell(14760), show_convert_tgi: cell(100.25) });
    assert.equal((await run(['--view', 'audience-eight', '--raw'], fakeTransport(() => stats({ Rows: [null], Totals: {}, TotalCount: '1' })))).code, 1);
});

test('a platform error passes through with its code and words; a login answer is 77; a wall is 76 with one request', async () => {
    const refused = fakeTransport(() => ({ status_code: 40003, message: '无权限' }));
    assert.match((await run(['--view', 'audience-eight'], refused)).err, /PLATFORM_ERROR.*40003.*无权限/);
    assertClosed(refused);
    assert.equal((await run(['--view', 'audience-eight'], fakeTransport(() => ({ status_code: 40101, message: '登录信息已失效，请重新登录' })))).code, 77);
    const wall = fakeTransport(() => raw({ sent: true, status: 429, text: '{}', headerNames: [] }));
    assert.equal((await run(['--view', 'audience-eight'], wall)).code, 76);
    assert.equal(wall.sent.length, 1);
    assertClosed(wall);
});

test('usage errors come before any transport: no / unknown view (prototype keys included), a window the page cannot send, a refer with spaces, a bad account', async () => {
    for (const argv of [
        [], ['--view', ''], ['--view', 'nope'], ['--view', 'constructor'], ['--view', '__proto__'], ['--view', 'toString'], ['--view', 'audience-eight', '--end', '2026-10-01'],
        ['--view', 'audience-eight', '--start', '2026-09-20', '--end', '2026-09-10'], ['--view', 'audience-eight', '--start', 'x'], ['--view', 'audience-eight', '--refer', 'a b'],
        ['--view', 'audience-eight', '--aavid', 'x1'], ['--view', 'audience-eight', '--limit', '3'], ['--view', 'audience-eight', '--bogus'],
    ]) {
        const fake = fakeTransport(() => eightAnswer());
        assertRefusedEarly(await run(argv, fake), fake, argv.join(' '));
    }
    assert.deepEqual(detailWindow({}, NOW), { start: '2026-09-23 00:00:00', end: '2026-09-29 23:59:59' });
    assert.deepEqual(detailWindow({ end: '2026-09-30' }, NOW), { start: '2026-09-24 00:00:00', end: '2026-09-30 23:59:59' }, 'ending today is allowed');
    assert.deepEqual(Object.keys(VIEWS), ['audience-eight', 'audience-category', 'material-video']);
    assert.equal(Object.hasOwn(detailBody(VIEWS['audience-eight'], { aavid: A, window: { start: 's', end: 'e' } }), 'refer'), false);
});

test('over HTTP the same request goes through fetch (a token request first, then the POST once); an empty 200 is SCHEMA_MISMATCH and the POST is not retried', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: A, gfversion: CONTEXT.gfversion } });
    const token = (url) => (url.pathname === '/getSecsdkCsrfToken' ? new Response(null, { status: 204, headers: { 'x-ware-csrf-token': '0,FAKE-TOKEN,86400' } }) : null);
    const ok = fakeFetch(({ url }) => token(url) ?? eightAnswer());
    const r = await httpRun(['qianchuan', 'report-detail', '--view', 'audience-eight', '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: COMMANDS, now: () => NOW } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(ok.calls.map((c) => c.method), ['HEAD', 'POST']);
    assert.equal(new URL(ok.calls[1].url).searchParams.get('reqFrom'), 'overview_big8');
    assert.equal(JSON.parse(ok.calls[1].body).DataSetKey, 'crowd_analysis_basic_chart_ad');
    const empty = fakeFetch(({ url }) => token(url) ?? new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const r2 = await httpRun(['qianchuan', 'report-detail', '--view', 'audience-eight', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS, now: () => NOW } });
    assert.equal(r2.code, 1);
    assert.match(r2.err, /SCHEMA_MISMATCH.*0 bytes/);
    assert.equal(empty.calls.filter((c) => c.method === 'POST').length, 1);
});
