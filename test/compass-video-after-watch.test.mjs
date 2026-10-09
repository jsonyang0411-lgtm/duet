import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as afterWatch from '../src/commands/compass/video-after-watch.mjs';
import {
    cell, damaged, fakeTransport, headerOf, listMatrix, metricCell, query, run, tableAnswer, tableHolders,
} from './compass-analysis-harness.mjs';

// 罗盘 短视频 看后搜 (video-after-watch): the videos still to be configured for search-after-watch. Every id, name and number is made up; the answer shape is the one the 2026-09-28
// capture of author_video_list showed. Window with the test clock: the figures 近7天 = 2026-09-22 … 2026-09-28, the videos published in the 60 days 2026-07-31 … 2026-09-28.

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
        'a video without its title': edit((c) => { delete c.video.video.video_title; }),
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
        const r = await run(['compass', 'video-after-watch'], fakeTransport(() => answer([row(0, { status: Number(code) })])), { compass: { 'video-after-watch': afterWatch } });
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(r.json().rows[0].auditStatus, { code: Number(code), name });
    }
    const other = await run(['compass', 'video-after-watch'], fakeTransport(() => answer([row(0, { status: 9 })])), { compass: { 'video-after-watch': afterWatch } });
    assert.deepEqual(other.json().rows[0].auditStatus, { code: 9, name: null });
    for (const [code, name] of [[-1, '全部'], [0, '短视频'], [1, '图文'], [2, null]]) {
        const r = await run(['compass', 'video-after-watch'], fakeTransport(() => answer([row(0, { contentType: code })])), { compass: { 'video-after-watch': afterWatch } });
        assert.deepEqual(r.json().rows[0].contentType, { code, name }, `content type ${code}`);
    }
    // a code that is a key of Object.prototype is not an enumeration member
    const proto = await run(['compass', 'video-after-watch'], fakeTransport(() => answer([row(0, { status: 'x' })])), { compass: { 'video-after-watch': afterWatch } });
    assert.equal(proto.code, 1);
});

test('video-after-watch: the result states both windows — the 7 days of the figures and the 60 days the videos were published in — and the request carries the publish window as the page builds it (video_date_info is JSON text)', async () => {
    const fake = fakeTransport(() => answer([row(0)]));
    const r = await run(['compass', 'video-after-watch'], fake, { compass: { 'video-after-watch': afterWatch } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-22', end: '2026-09-28' });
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
    const a = await run(['compass', 'video-after-watch'], fakeTransport(() => answer([lean])), { compass: { 'video-after-watch': afterWatch } });
    const b = await run(['compass', 'video-after-watch'], fakeTransport(() => answer([full])), { compass: { 'video-after-watch': afterWatch } });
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
