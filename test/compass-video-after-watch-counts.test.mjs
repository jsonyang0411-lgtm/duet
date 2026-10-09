import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as counts from '../src/commands/compass/video-after-watch-counts.mjs';
import { damaged, fakeTransport, headerOf, query, readMatrix, run } from './compass-analysis-harness.mjs';

// 罗盘 短视频 看后搜 counters (video-after-watch-counts). Every number is made up; the shape is the one the 2026-09-28 capture of video_cnt_v2 showed (the counts sit beside st, no `data`).
// The test clock is 2026-09-29 10:00 Beijing: the window is yesterday, 2026-09-28.

const COMMANDS = { compass: { 'video-after-watch-counts': counts } };
const CNT = { 0: 211, 1: 12, 2: 23, 3: 34, 4: 45, 5: 56, 6: 41 };
const answer = () => ({ st: 0, msg: '', video_cnt: { ...CNT } });

readMatrix({
    command: 'video-after-watch-counts', mod: counts, path: '/compass_api/shop/mall/dd_search/after_watch/video_cnt_v2',
    expectedQuery: () => ({ date_type: '20', begin_date: '2026/09/28 00:00:00', end_date: '2026/09/28 00:00:00', activity_id: '' }),
    expectedHeaders: { 'Agw-Js-Conv': 'str' }, noData: true, rawBreak: (a) => { delete a.video_cnt; },
    answer,
    expectResult: (r) => {
        assert.deepEqual(r.window, { dateType: '20', dateTypeName: '近1天', begin: '2026-09-28', end: '2026-09-28' });
        assert.deepEqual(r.counts, [
            { code: 0, name: '全部', count: 211 }, { code: 1, name: '待优化', count: 12 }, { code: 2, name: '已优化', count: 23 }, { code: 3, name: '审核中', count: 34 },
            { code: 4, name: '审核不通过', count: 45 }, { code: 5, name: '权益失效', count: 56 }, { code: 6, name: '待配置', count: 41 },
        ]);
    },
    breakers: {
        'video_cnt missing': (a) => { delete a.video_cnt; },
        'video_cnt null': (a) => { a.video_cnt = null; },
        'video_cnt a list': (a) => { a.video_cnt = [1, 2, 3, 4, 5, 6, 7]; },
        'a status missing': (a) => { delete a.video_cnt[3]; },
        'the total missing': (a) => { delete a.video_cnt[0]; },
        'an unknown status key': (a) => { a.video_cnt[7] = 1; },
        'a prototype-like key': (a) => { a.video_cnt.constructor = 1; },
        'a count that is text': (a) => { a.video_cnt[2] = '23'; },
        'a count with a fraction': (a) => { a.video_cnt[2] = 2.5; },
        'a negative count': (a) => { a.video_cnt[2] = -1; },
        'a count above 2^53': (a) => { a.video_cnt[2] = 9007199254740993; },
        'a count that is null': (a) => { a.video_cnt[2] = null; },
        'a status count above the total': (a) => { a.video_cnt[4] = 500; },
    },
});

test('video-after-watch-counts: zero counts are counts, and the total is not required to equal the sum (only not to be exceeded)', async () => {
    const zero = damaged(answer(), (a) => { a.video_cnt = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 }; });
    const r = await run(['compass', 'video-after-watch-counts'], fakeTransport(() => zero), COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().counts.map((c) => c.count), [0, 0, 0, 0, 0, 0, 0]);
    const loose = damaged(answer(), (a) => { a.video_cnt[0] = 999; });
    const l = await run(['compass', 'video-after-watch-counts'], fakeTransport(() => loose), COMMANDS);
    assert.equal(l.code, 0, l.err);
    assert.equal(l.json().counts[0].count, 999);
});

test('video-after-watch-counts: yesterday follows the Beijing calendar; the request has the captured key order and only the id-as-text header', async () => {
    const fake = fakeTransport(() => answer());
    const r = await run(['compass', 'video-after-watch-counts'], fake, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([...new URL(fake.sent[0].url).searchParams.keys()], ['date_type', 'begin_date', 'end_date', 'activity_id']);
    assert.deepEqual(query(fake.sent[0]).begin_date, query(fake.sent[0]).end_date);
    assert.equal(headerOf(fake.sent[0], 'agw-js-conv'), 'str');
    assert.equal(headerOf(fake.sent[0], 'x-e2e-platform'), undefined);
});

test('video-after-watch-counts: the fixture tells its counts apart', () => {
    assert.equal(new Set(Object.values(CNT)).size, 7);
});

test('video-after-watch-counts: help names the codes and what is not asserted', () => {
    const h = counts.help;
    assert.match(h.split('\n')[0], /^dy compass video-after-watch-counts — .* \(read only\)$/);
    assert.match(h, /待配置/);
    assert.match(h, /not asserted/);
    assert.match(h, /Not verified/);
});
