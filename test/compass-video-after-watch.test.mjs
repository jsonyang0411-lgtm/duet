import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as afterWatch from '../src/commands/compass/video-after-watch.mjs';
import {
    cell, damaged, fakeTransport, headerOf, listMatrix, metricCell, query, run, tableAnswer, tableHolders,
} from './compass-analysis-harness.mjs';
import { LATEST_EARLY, RANGE, assertConfigRequest, pathsOf, pickerConfig } from './compass-picker-fixtures.mjs';
import { videoOf } from '../src/commands/compass/video-common.mjs';

// 罗盘 短视频 看后搜 (video-after-watch): the videos still to be configured for search-after-watch. Every id, name and number is made up; the answer shape is the one the 2026-09-28
// capture of author_video_list showed. Window with the test clock: the figures 近7天 = 2026-09-22 … 2026-09-28, the videos published in the 60 days 2026-07-31 … 2026-09-28.
// The figures' window is the page's date picker's (the 看后搜 block asks data_range_v2 with data_type doudian_search_after_watch_author_video and no path: video-self.json record 195, the list at 261), so
// the matrix answers that configuration first (cfg.picker); the 发布时间 window is NOT the picker's - the page builds it from the clock (see the tests at the end).
const AFTER_WATCH_PICKER = { biz: 'doudian_search_after_watch_author_video', path: null };

const id19 = (base, i) => String(BigInt(base) + BigInt(i));
const METRICS = ['watch_cnt', 'prod_show_ucnt', 'pay_ucnt', 'pay_amt', 'all_prod_show_ucnt', 'prod_show_ucnt_rate', 'pay_show_rate'];
const UNIT = { watch_cnt: 5, prod_show_ucnt: 5, pay_ucnt: 5, pay_amt: 3, all_prod_show_ucnt: 5, prod_show_ucnt_rate: 4, pay_show_rate: 4 };
/** The value of a metric of row k: every number differs from every other, so a column read as another shows. */
const valueOf = (name, k) => (METRICS.indexOf(name) + 1) * 1000 + k * 10 + METRICS.indexOf(name);

function row(i, { status = 6, contentType = 0, source = 0, canOpt = 1 } = {}) {
    const k = i + 1;
    const info = {
        video: {
            cell_type: 52,
            video: {
                author: { author_id: `7100000000000${k}`, cover_url: 'https://example.invalid/a.png', fans_cnt: 5000 + k, nick_name: `测试账号${k}`, qr_code: '', short_id: `s${k}00` },
                duration: 20 + k, is_ecom: true, play_url: 'https://example.invalid/p.mp4', publish_time: 1790000000 + k * 1000, qr_code: '', video_cover: 'https://example.invalid/c.png',
                video_id: id19('4000000000000000001', i), video_status: 1, video_title: `测试视频${k}`,
            },
        },
        author: { cell_type: 55, author: { author_id: `7100000000000${k}`, cover_url: 'https://example.invalid/a.png', fans_cnt: 5000 + k, nick_name: `测试账号${k}`, qr_code: '', short_id: `s${k}00` } },
        graphic: { cell_type: 53 },
        audit_status: metricCell(cell(5, status)), content_type: metricCell(cell(5, contentType)), source: metricCell(cell(5, source)), can_opt: metricCell(cell(5, canOpt)),
        // cells the command does not project: they must not be needed for a row to be read
        estimated: metricCell({ unit: 5, value_str: '预计' }), hover_text: metricCell({ unit: 5 }), recommend_product: { cell_type: 70, product_list: [] }, recommend_query: { cell_type: 6, str_list: [] },
    };
    for (const name of METRICS) info[name] = metricCell(cell(UNIT[name], valueOf(name, k)));
    return { cell_info: info };
}
const answer = (rows, total = rows.length, page = 1) => tableAnswer('info_list', rows, { total, page, pageSize: 5 });
const edit = (fn) => (a) => fn(a.data.module_data.info_list.compass_general_table_value.data[0].cell_info);

const expectedQuery = (page, size) => ({
    audit_status: '6', content_type: '-1',
    video_date_info: '{"date_type":999,"begin_date":"2026-07-31 00:00:00","end_date":"2026-09-28 00:00:00","activity_id":""}',
    page_no: String(page), page_size: String(size), date_type: '21', end_date: '2026/09/28 00:00:00', begin_date: '2026/09/22 00:00:00', activity_id: '', is_activity: 'false',
    source: '0', video_publish_date: '2026-07-31 00:00:00', sort_field: '', is_asc: 'false', scene_type: '1',
});

const metricBreakers = (names) => Object.fromEntries(names.flatMap((n) => [
    [`${n} column missing`, edit((c) => { delete c[n]; })],
    [`${n} without index_values`, edit((c) => { c[n] = { cell_type: 2 }; })],
    [`${n} value text`, edit((c) => { c[n].index_values.value = { unit: 5, value: '5' }; })],
    [`${n} without unit`, edit((c) => { c[n].index_values.value = { value: 5 }; })],
]));

listMatrix({
    command: 'video-after-watch', mod: afterWatch, path: afterWatch.PATH, pageSize: 5, window: 'last7', expectedQuery, expectedHeaders: { 'Agw-Js-Conv': 'str' },
    picker: AFTER_WATCH_PICKER, pickerLabel: '罗盘短视频看后搜列表',
    row, answer, ...tableHolders('info_list'),
    expectRows: (rows) => {
        assert.equal(rows.length, 2);
        assert.deepEqual(rows[0].video, {
            videoId: '4000000000000000001', title: '测试视频1', publishTime: '2026-09-21 22:30:00', publishTimestamp: 1790001000, duration: 21, status: 1, statusName: 'PUBLIC', isEcom: true,
            author: { authorId: '71000000000001', name: '测试账号1', shortId: 's100', fansCnt: 5001 },
        });
        assert.equal(rows[1].video.videoId, '4000000000000000002');
        assert.equal(rows[1].video.title, '测试视频2');
        for (const [i, r] of rows.entries()) {
            assert.deepEqual(Object.keys(r.metrics), METRICS, 'the seven figures, in the order documented');
            for (const name of METRICS) {
                assert.equal(r.metrics[name].value, valueOf(name, i + 1), name);
                assert.equal(r.metrics[name].unitCode, UNIT[name], name);
            }
            assert.deepEqual(r.metrics.pay_amt.unit, 'fen');
            assert.deepEqual(r.auditStatus, { code: 6, name: '待配置' });
            assert.deepEqual(r.contentType, { code: 0, name: '短视频' });
            assert.equal(r.source, 0);
            assert.equal(r.canOptimize, 1);
        }
    },
    breakers: {
        'the video cell missing': edit((c) => { delete c.video; }),
        'a video without its id': edit((c) => { delete c.video.video.video_id; }),
        'a video id above 2^53': edit((c) => { c.video.video.video_id = 4000000000000000001; }),
        'a video without its author': edit((c) => { delete c.video.video.author; }),
        'a video title that is a number': edit((c) => { c.video.video.video_title = 5; }),
        'a video title that is a list': edit((c) => { c.video.video.video_title = []; }),
        'a video title that is an object': edit((c) => { c.video.video.video_title = { text: 'x' }; }),
        'a video without publish_time': edit((c) => { delete c.video.video.publish_time; }),
        ...metricBreakers([...METRICS, 'audit_status', 'content_type', 'source', 'can_opt']),
        'audit_status a fraction': edit((c) => { c.audit_status.index_values.value = { unit: 5, value: 6.5 }; }),
        'audit_status with no value (unit none)': edit((c) => { c.audit_status.index_values.value = { unit: 6 }; }),
        'content_type text': edit((c) => { c.content_type.index_values.value = { unit: 5, value: 'video' }; }),
    },
    extraUsage: [['--status', '0'], ['--audit-status', '1'], ['--content-type', '1'], ['--source', '1'], ['--video-id', '1'], ['--publish-days', '7']],
});

test('video-after-watch: the codes are named with the page\'s own enumeration and never invented — every audit_status the page lists, an unknown one (name null), the three content types', async () => {
    const names = { 0: '全部', 1: '待优化', 2: '已优化', 3: '审核中', 4: '审核不通过', 5: '权益失效', 6: '待配置' };
    for (const [code, name] of Object.entries(names)) {
        const r = await run(['compass', 'video-after-watch'], fakeTransport(() => answer([row(0, { status: Number(code) })]), { picker: true }), { compass: { 'video-after-watch': afterWatch } });
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(r.json().rows[0].auditStatus, { code: Number(code), name });
    }
    const other = await run(['compass', 'video-after-watch'], fakeTransport(() => answer([row(0, { status: 9 })]), { picker: true }), { compass: { 'video-after-watch': afterWatch } });
    assert.deepEqual(other.json().rows[0].auditStatus, { code: 9, name: null });
    for (const [code, name] of [[-1, '全部'], [0, '短视频'], [1, '图文'], [2, null]]) {
        const r = await run(['compass', 'video-after-watch'], fakeTransport(() => answer([row(0, { contentType: code })]), { picker: true }), { compass: { 'video-after-watch': afterWatch } });
        assert.deepEqual(r.json().rows[0].contentType, { code, name }, `content type ${code}`);
    }
    // a code that is a key of Object.prototype is not an enumeration member
    const proto = await run(['compass', 'video-after-watch'], fakeTransport(() => answer([row(0, { status: 'x' })]), { picker: true }), { compass: { 'video-after-watch': afterWatch } });
    assert.equal(proto.code, 1);
});

test('video-after-watch: the result states both windows — the 7 days of the figures and the 60 days the videos were published in — and the request carries the publish window as the page builds it (video_date_info is JSON text)', async () => {
    const fake = fakeTransport(() => answer([row(0)]), { picker: true });
    const r = await run(['compass', 'video-after-watch'], fake, { compass: { 'video-after-watch': afterWatch } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-22', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'data_range_map 21' });
    assert.deepEqual(r.json().publishWindow, { begin: '2026-07-31', end: '2026-09-28' });
    const q = query(fake.sent[0]);
    assert.deepEqual(JSON.parse(q.video_date_info), { date_type: 999, begin_date: '2026-07-31 00:00:00', end_date: '2026-09-28 00:00:00', activity_id: '' });
    assert.equal(q.video_publish_date, JSON.parse(q.video_date_info).begin_date, 'the page sets video_publish_date to the filter\'s begin_date');
    assert.equal(headerOf(fake.sent[0], 'x-e2e-platform'), undefined);
    assert.equal(headerOf(fake.sent[0], 'agw-js-conv'), 'str');
    assert.deepEqual([...new URL(fake.sent[0].url).searchParams.keys()], Object.keys(expectedQuery(1, 5)), 'the captured key order');
    // 60 days is counted back from the window's last day, so across a month boundary it is still 60 days
    assert.equal((Date.parse('2026-09-28') - Date.parse('2026-07-31')) / 86400000, 59);
});

test('video-after-watch: the unprojected cells are not needed — a row without the estimates, hover texts and recommended products is read the same; one more cell does not change the projection', async () => {
    const lean = row(0);
    for (const k of ['estimated', 'hover_text', 'recommend_product', 'recommend_query', 'graphic', 'author']) delete lean.cell_info[k];
    const full = row(0);
    const a = await run(['compass', 'video-after-watch'], fakeTransport(() => answer([lean]), { picker: true }), { compass: { 'video-after-watch': afterWatch } });
    const b = await run(['compass', 'video-after-watch'], fakeTransport(() => answer([full]), { picker: true }), { compass: { 'video-after-watch': afterWatch } });
    assert.equal(a.code, 0, a.err);
    assert.deepEqual(a.json().rows, b.json().rows);
});

test('video-after-watch: the fixture tells its fields apart — the seven figures, the four codes and the ids of a row are all different numbers', () => {
    const r = row(0, { status: 6, contentType: 1, source: 3, canOpt: 2 });
    const values = METRICS.map((n) => r.cell_info[n].index_values.value.value);
    assert.equal(new Set(values).size, METRICS.length);
    const codes = ['audit_status', 'content_type', 'source', 'can_opt'].map((n) => r.cell_info[n].index_values.value.value);
    assert.equal(new Set(codes).size, 4);
    assert.ok(!values.some((v) => codes.includes(v)));
});

test('video-after-watch: help says what the list is, names the filters that are not offered and what was not verified', () => {
    const h = afterWatch.help;
    assert.match(h.split('\n')[0], /^dy compass video-after-watch — .* \(read only\)$/);
    assert.match(h, /待配置/);
    assert.match(h, /not offered/);
    assert.match(h, /Nothing is configured/);
    assert.match(h, /Not verified/);
    assert.equal(Object.hasOwn(afterWatch.options, 'execute'), false);
});

// ---- the figures' window is the page's date picker's, the 发布时间 window is the clock's (CHANGED 2026-10-10) -----------------------------------------------
// The 看后搜 block of the 账号分析 page asks GET data_range_v2 with data_type doudian_search_after_watch_author_video (and no path) before it asks author_video_list (video-self.json: record 195, the list at 261);
// its 近7天 window is the picker's. The 发布时间 filter next to it is another control: the page's range picker "近60天" is dayjs() minus 60 days … dayjs() minus 1 day, the clock's (search/static/js/async/5564.e8052eb7.js,
// module 71040), not the platform's last day with data. At 02:38 on 2026-10-10 this command answered [PLATFORM_ERROR] st 621100601 「参数校验失败」 with both windows computed from the clock.

test('video-after-watch: the first request is the page\'s date configuration (doudian_search_after_watch_author_video, no path); the list is asked second with the 7 days it gives - a last day with data two days before today - and the 60-day 发布时间 window still ends yesterday', async () => {
    const fake = fakeTransport(() => answer([row(0)]), { picker: { config: pickerConfig({ latest: LATEST_EARLY }) } });
    const r = await run(['compass', 'video-after-watch'], fake, { compass: { 'video-after-watch': afterWatch } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(fake.order), [RANGE, afterWatch.PATH], 'the configuration alone first, then the list');
    assertConfigRequest(fake.order[0], { biz: 'doudian_search_after_watch_author_video', path: null });
    assert.deepEqual(afterWatch.PICKER, { biz: 'doudian_search_after_watch_author_video', path: null });
    const q = query(fake.sent[0]);
    assert.deepEqual([q.date_type, q.begin_date, q.end_date], ['21', '2026/09/21 00:00:00', '2026/09/27 00:00:00'], 'the figures: the picker\'s 7 days');
    assert.deepEqual(JSON.parse(q.video_date_info), { date_type: 999, begin_date: '2026-07-31 00:00:00', end_date: '2026-09-28 00:00:00', activity_id: '' }, 'the videos published in the 60 days ending yesterday by the clock');
    assert.equal(q.video_publish_date, '2026-07-31 00:00:00');
    assert.deepEqual(r.json().window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-21', end: '2026-09-27', latestDate: '2026-09-27', endsYesterday: false, from: 'data_range_map 21' });
    assert.deepEqual(r.json().publishWindow, { begin: '2026-07-31', end: '2026-09-28' });
    assert.equal(r.err, '[WINDOW_NOT_YESTERDAY] 罗盘短视频看后搜列表: the platform has data up to 2026-09-27; the 近7天 window is 2026-09-21 … 2026-09-27 — yesterday\'s data (2026-09-28) is not ready yet\n');
});

test('video-after-watch: with a last day with data of yesterday the request is byte for byte the one sent before the configuration was read, the result says both windows end yesterday, and the run is silent', async () => {
    const fake = fakeTransport(() => answer([row(0)]), { picker: true });
    const r = await run(['compass', 'video-after-watch'], fake, { compass: { 'video-after-watch': afterWatch } });
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent[0].url, 'https://compass.jinritemai.com/compass_api/shop/mall/dd_search/after_watch/author_video_list?audit_status=6&content_type=-1&video_date_info=%7B%22date_type%22%3A999%2C%22begin_date%22%3A%222026-07-31+00%3A00%3A00%22%2C%22end_date%22%3A%222026-09-28+00%3A00%3A00%22%2C%22activity_id%22%3A%22%22%7D&page_no=1&page_size=5&date_type=21&end_date=2026%2F09%2F28+00%3A00%3A00&begin_date=2026%2F09%2F22+00%3A00%3A00&activity_id=&is_activity=false&source=0&video_publish_date=2026-07-31+00%3A00%3A00&sort_field=&is_asc=false&scene_type=1');
    assert.deepEqual(fake.sent[0].headers, [['Agw-Js-Conv', 'str']], 'the list keeps its one header; the configuration read carries the same one');
    assert.equal(r.err, '');
    assert.deepEqual(r.json().publishWindow, { begin: '2026-07-31', end: '2026-09-28' });
});

test('video-after-watch: a paging run reads the configuration once and gives every page the same figures window and the same publish window', async () => {
    const pool = Array.from({ length: 5 }, (_, i) => row(i));
    const fake = fakeTransport((req) => {
        const page = Number(query(req).page_no);
        return answer(pool.slice((page - 1) * 2, page * 2), 5, page);
    }, { picker: { config: pickerConfig({ latest: LATEST_EARLY }) } });
    const r = await run(['compass', 'video-after-watch', '--page-size', '2', '--max-pages', '9'], fake, { compass: { 'video-after-watch': afterWatch } });
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.configs.length, 1);
    assert.equal(fake.sent.length, 3);
    for (const req of fake.sent) {
        const q = query(req);
        assert.deepEqual([q.begin_date, q.end_date, JSON.parse(q.video_date_info).end_date], ['2026/09/21 00:00:00', '2026/09/27 00:00:00', '2026-09-28 00:00:00']);
    }
    assert.equal(r.err.split('\n').filter(Boolean).length, 1, 'one note, not one per page');
});

// ---- a video without a title ---------------------------------------------------------------------------------------------------------------------
// The main window's live read of 2026-10-10 (key names only): in one row of page 1 the video object held author, duration, is_ecom, play_url, publish_time, qr_code, video_cover, video_id and video_status -
// and no video_title (every row of the 2026-09-28 capture had one). The title is optional in this list: null when the key is absent. The fixtures' values are made up.

test('video-after-watch: a video without video_title has the title null and every other field of the row is read as before; a title that is not text is still SCHEMA_MISMATCH', async () => {
    const rows = [row(0), row(1), row(2)];
    delete rows[1].cell_info.video.video.video_title;
    const r = await run(['compass', 'video-after-watch'], fakeTransport(() => answer(rows), { picker: true }), { compass: { 'video-after-watch': afterWatch } });
    assert.equal(r.code, 0, r.err);
    assert.equal(r.err, '');
    assert.deepEqual(r.json().rows.map((x) => x.video.title), ['测试视频1', null, '测试视频3'], 'the other rows keep their titles');
    const titled = await run(['compass', 'video-after-watch'], fakeTransport(() => answer([row(1)]), { picker: true }), { compass: { 'video-after-watch': afterWatch } });
    assert.deepEqual({ ...r.json().rows[1], video: { ...r.json().rows[1].video, title: '测试视频2' } }, titled.json().rows[0], 'the row without a title is the row with one, apart from the title');
    assert.equal(r.json().total, 3);
    for (const [what, title] of [['null', null], ['the empty text', '']]) {
        const odd = row(0);
        odd.cell_info.video.video.video_title = title;
        const o = await run(['compass', 'video-after-watch'], fakeTransport(() => answer([odd]), { picker: true }), { compass: { 'video-after-watch': afterWatch } });
        assert.equal(o.code, 0, `${what}: ${o.err}`);
        assert.equal(o.json().rows[0].video.title, null, what);
    }
    for (const [what, title] of [['a number', 5], ['a list', []], ['an object', { text: 'x' }], ['true', true]]) {
        const bad = row(0);
        bad.cell_info.video.video.video_title = title;
        const b = await run(['compass', 'video-after-watch'], fakeTransport(() => answer([bad]), { picker: true }), { compass: { 'video-after-watch': afterWatch } });
        assert.equal(b.code, 1, what);
        assert.match(b.err, /SCHEMA_MISMATCH.*video_title.*is not a string/, what);
        assert.equal(b.out, '', what);
    }
});

test('video-after-watch --raw keeps the whole answer with a video that has no title', async () => {
    const rows = [row(0), row(1)];
    delete rows[0].cell_info.video.video.video_title;
    const a = answer(rows);
    const r = await run(['compass', 'video-after-watch', '--raw'], fakeTransport(() => a, { picker: true }), { compass: { 'video-after-watch': afterWatch } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows, a.data.module_data.info_list.compass_general_table_value.data);
});

test('videoOf: the title is required unless the caller says it may be missing - the 视频明细 list (video-list) keeps the strict form, the 看后搜 list asks for the other', () => {
    const v = row(0).cell_info.video.video;
    const bare = { ...v };
    delete bare.video_title;
    assert.equal(videoOf(v, 'x').title, '测试视频1');
    assert.throws(() => videoOf(bare, 'x'), /SCHEMA_MISMATCH.*"video_title" is missing/, 'the default: refused');
    assert.throws(() => videoOf(bare, 'x', {}), /SCHEMA_MISMATCH.*"video_title" is missing/);
    assert.throws(() => videoOf(bare, 'x', { withAd: false, titleOptional: false }), /SCHEMA_MISMATCH.*"video_title" is missing/);
    assert.equal(videoOf(bare, 'x', { titleOptional: true }).title, null);
    assert.equal(videoOf(v, 'x', { titleOptional: true }).title, '测试视频1', 'a title that is there is kept');
    assert.throws(() => videoOf({ ...bare, video_title: 5 }, 'x', { titleOptional: true }), /SCHEMA_MISMATCH.*"video_title" is not a string/);
    for (const key of ['video_id', 'publish_time', 'duration', 'video_status', 'is_ecom', 'author']) {
        const broken = { ...v };
        delete broken[key];
        delete broken.video_title;
        assert.throws(() => videoOf(broken, 'x', { titleOptional: true }), /SCHEMA_MISMATCH/, `${key} is still required when the title may be missing`);
    }
});
