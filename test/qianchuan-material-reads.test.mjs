import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as materialDetail from '../src/commands/qianchuan/material-detail.mjs';
import * as materialTags from '../src/commands/qianchuan/material-tags.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';
import { AAVID, GFVERSION, lostConnection, pageFactory, raw, runCommand } from './qianchuan-write-helpers.mjs';

// The read commands `qianchuan material-detail` and `qianchuan material-tags` (QC-10). The platform is a stand-in behind the real page
// transport; every id, name and number here is made up, in the structure the 2026-09-28 captures showed.

const LIST = { video: '/ad/api/creation/material/video-list', image: '/ad/api/creation/material/image-list' };
const TAGS = '/ad/api/tool/v1/tag-library/get-material-tags';

const video = (n, over = {}) => ({
    itemId: `v${String(n).padStart(31, '0')}`, materialId: String(1000000000000000100n + BigInt(n)), title: `测试视频${n}`, imageMode: 2, duration: 10 + n / 2, width: 700 + n,
    height: 1200 + n, source: 3, createTime: '2026-09-20T10:00:00+08:00', auditStatus: 1, materialDeliveryStatus: 4, aigc: false, ...over,
});
const image = (n, over = {}) => ({
    imageId: String(1000000000000000200n + BigInt(n)), materialid: String(1000000000000000300n + BigInt(n)), fileName: `2026092000000${n}`, imageUris: [`tos-test/img${n}`],
    imageUrls: [`https://example.invalid/${n}.png`], imageMode: 3, width: 800 + n, height: 900 + n, source: 4, createTime: '2026-09-19T09:00:00+08:00', auditStatus: 1,
    materialDeliveryStatus: 2, aigc: false, ...over,
});

/** A 素材库 with `rows` (newest first), paged like the platform pages it; `state.reads` keeps what was asked. */
function library(type, rows, state) {
    return ({ url }) => {
        const page = Number(url.searchParams.get('page'));
        const size = Number(url.searchParams.get('pageSize'));
        state.reads.push({ path: url.pathname, page, size, query: Object.fromEntries(url.searchParams) });
        if (state.broken) return state.broken({ url, page, size });
        return {
            status_code: 0, message: 'success',
            data: { [type === 'video' ? 'personalVideos' : 'personalPictures']: rows.slice((page - 1) * size, page * size), total: String(rows.length), hasMore: page * size < rows.length, isHitWhiteList: false },
        };
    };
}

/** One run; every run asserts its cleanup (as many transports closed as made; a usage error makes none). */
async function go(argv, module, name, handler, { expectMade = 1, context } = {}) {
    const factory = pageFactory(handler, context === undefined ? {} : { context });
    const r = await runCommand(argv, module, name, factory);
    assert.equal(factory.closed, factory.made, `every transport that was made was closed (${argv.join(' ')})`);
    assert.equal(factory.made, expectMade, `transports made (${argv.join(' ')})`);
    return { ...r, factory };
}
const detail = (argv, handler, o) => go(argv, materialDetail, 'material-detail', handler, o);
const tags = (argv, handler, o) => go(argv, materialTags, 'material-tags', handler, o);
const V0 = video(0).materialId;
const V3 = video(3).materialId;

test('material-detail: the fixtures tell their fields apart, and rows of one listing differ from each other', () => {
    for (const row of [video(1), image(1)]) {
        const values = Object.entries(row).filter(([k]) => !['imageUris', 'imageUrls'].includes(k)).map(([, v]) => JSON.stringify(v));
        assert.equal(new Set(values).size, values.length, values.join(' | '));
    }
    assert.notEqual(video(1).title, video(2).title);
    assert.notEqual(image(1).materialid, image(2).materialid);
});

test('material-detail: the listing request of the 素材库 page, page by page, and the found row projected — a video\'s name is its title', async () => {
    const state = { reads: [] };
    const rows = [video(0), video(1), video(2), video(3, { tags: [{ tagId: '9' }] })];
    const r = await detail(['--type', 'video', '--id', V3, '--page-size', '2'], library('video', rows, state));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(state.reads.map((x) => [x.path, x.page, x.size]), [[LIST.video, 1, 2], [LIST.video, 2, 2]], 'pages until the material is on one, no more');
    const q = state.reads[0].query;
    assert.deepEqual(Object.keys(q).sort(),
        ['page', 'pageSize', 'orderBy', 'field', 'queryString', 'source', 'tags', 'imageModes', 'analysisType', 'from', 'metrics', 'metricsStartTime', 'metricsEndTime', 'auditStatuses', 'materialDeliveryStatus', 'aavid', 'gfversion'].sort(),
        'the keys of the captured request of the 视频库 page, and no signature parameter');
    assert.equal(q.aavid, AAVID);
    assert.equal(q.gfversion, GFVERSION);
    const res = r.json();
    assert.deepEqual([res.command, res.type, res.id, res.found, res.complete, res.pagesRead, res.rowsRead], ['material-detail', 'video', V3, true, true, 2, 4]);
    assert.deepEqual(res.material, {
        materialId: V3, title: '测试视频3', videoId: video(3).itemId, duration: 11.5, width: 703, height: 1203, imageMode: 2, source: 3, auditStatus: 1, deliveryStatus: 4, aigc: false,
        createTime: '2026-09-20T10:00:00+08:00', name: '测试视频3', nameField: 'title', apiIdField: 'itemId', hasTags: true, tags: [{ tagId: '9' }],
    });
    const first = await detail(['--type', 'video', '--id', V0], library('video', rows, { reads: [] }));
    assert.equal(first.json().material.hasTags, false);
    assert.equal(first.json().material.tags, null, 'no tags key: null, and hasTags says the key was not there');
    assert.equal(first.json().pagesRead, 1);
});

test('material-detail: an image is found by its materialid; its name is fileName; tags null are kept as null with hasTags true', async () => {
    const rows = [image(1), image(2, { tags: null })];
    const r = await detail(['--type', 'image', '--id', image(2).materialid], library('image', rows, { reads: [] }));
    assert.equal(r.code, 0, r.err);
    const m = r.json().material;
    assert.deepEqual([m.materialId, m.imageId, m.fileName, m.name, m.nameField, m.apiIdField, m.hasTags, m.tags], [image(2).materialid, image(2).imageId, '20260920000002', '20260920000002', 'fileName', 'imageUris[0]', true, null]);
    assert.equal(r.json().found, true);
});

test('material-detail: not found — a listing that ended says so (complete), a bounded scan does not (incomplete); both are data, exit 0', async () => {
    const rows = [video(0), video(1), video(2)];
    const ended = await detail(['--type', 'video', '--id', '1000000000000000999'], library('video', rows, { reads: [] }));
    assert.equal(ended.code, 0, ended.err);
    assert.deepEqual([ended.json().found, ended.json().complete, ended.json().pagesRead, ended.json().rowsRead, ended.json().material], [false, true, 1, 3, null]);
    const bounded = await detail(['--type', 'video', '--id', '1000000000000000999', '--page-size', '1', '--max-pages', '2'], library('video', rows, { reads: [] }));
    assert.deepEqual([bounded.json().found, bounded.json().complete, bounded.json().pagesRead, bounded.json().rowsRead], [false, false, 2, 2]);
    const empty = await detail(['--type', 'image', '--id', '1000000000000000999'], library('image', [], { reads: [] }));
    assert.deepEqual([empty.json().found, empty.json().complete, empty.json().rowsRead], [false, true, 0], 'a legit empty listing');
});

test('material-detail: --raw returns the platform\'s whole row untouched (its contract is checked all the same)', async () => {
    const row = video(1, { extraField: { keep: 'me' } });
    const r = await detail(['--type', 'video', '--id', row.materialId, '--raw'], library('video', [row], { reads: [] }));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().material, row);
    const bad = video(1);
    delete bad.title;
    const b = await detail(['--type', 'video', '--id', bad.materialId, '--raw'], library('video', [bad], { reads: [] }));
    assert.equal(b.code, 1);
    assert.match(b.err, /SCHEMA_MISMATCH.*"title"/);
    assert.equal(b.out, '');
});

test('material-detail: an answer that is not the shape seen is SCHEMA_MISMATCH (exit 1, nothing on stdout, one request)', async () => {
    const good = video(1);
    const answers = {
        'data missing': { status_code: 0, message: 'success' },
        'list missing': { status_code: 0, data: { total: '1', hasMore: false } },
        'list null': { status_code: 0, data: { personalVideos: null, total: '1', hasMore: false } },
        'list is an object': { status_code: 0, data: { personalVideos: {}, total: '1', hasMore: false } },
        'row without an id': { status_code: 0, data: { personalVideos: [{ title: 'x', itemId: 'v1' }], total: '1', hasMore: false } },
        'row that is not an object': { status_code: 0, data: { personalVideos: [null], total: '1', hasMore: false } },
        'total malformed': { status_code: 0, data: { personalVideos: [good], total: 'many', hasMore: false } },
        'hasMore missing': { status_code: 0, data: { personalVideos: [good], total: '1' } },
        'hasMore is text': { status_code: 0, data: { personalVideos: [good], total: '1', hasMore: 'no' } },
        'itemId missing': { status_code: 0, data: { personalVideos: [{ ...good, itemId: undefined }], total: '1', hasMore: false } },
        'title of another type': { status_code: 0, data: { personalVideos: [{ ...good, title: 7 }], total: '1', hasMore: false } },
    };
    for (const [name, a] of Object.entries(answers)) {
        const r = await detail(['--type', 'video', '--id', good.materialId], () => a);
        assert.equal(r.code, 1, name);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, name);
        assert.equal(r.out, '', name);
        assert.equal(r.factory.sent.length, 1, name);
    }
    const twice = await detail(['--type', 'video', '--id', good.materialId], library('video', [good, good], { reads: [] }));
    assert.equal(twice.code, 1);
    assert.match(twice.err, /SCHEMA_MISMATCH.*2 times/);
    const image404 = await detail(['--type', 'image', '--id', image(1).materialid], library('video', [], { reads: [] }));
    assert.equal(image404.code, 1, 'the image endpoint answered the video shape');
});

test('material-detail: a business error passes through with its code and words; the platform\'s login words are exit 77; a wall is 76', async () => {
    const business = await detail(['--type', 'video', '--id', V0], () => ({ status_code: 2001, message: '服务器开小差' }));
    assert.equal(business.code, 1);
    assert.match(business.err, /\[PLATFORM_ERROR\].*status_code 2001 — 服务器开小差/);
    const login = await detail(['--type', 'video', '--id', V0], () => ({ status_code: 40101, message: '登录信息已失效，请重新登录' }));
    assert.equal(login.code, 77);
    assert.match(login.err, /SESSION_EXPIRED/);
    const wall = await detail(['--type', 'video', '--id', V0], () => raw({ sent: true, status: 429, text: '{}', headerNames: [] }));
    assert.equal(wall.code, 76);
    assert.equal(wall.factory.sent.length, 1, 'one request, then it stopped');
});

test('material-detail: several pages, a short last page, duplicate first row (a listing that ignores the page parameter is refused)', async () => {
    const rows = Array.from({ length: 5 }, (_, i) => video(i));
    const state = { reads: [] };
    const last = await detail(['--type', 'video', '--id', video(4).materialId, '--page-size', '2'], library('video', rows, state));
    assert.deepEqual(state.reads.map((x) => x.page), [1, 2, 3]);
    assert.deepEqual([last.json().found, last.json().complete, last.json().rowsRead], [true, true, 5], 'found on the short last page: the listing ended');
    // the same first row on every page: not read twice, never treated as data
    const stuck = await detail(['--type', 'video', '--id', '1000000000000000999', '--page-size', '2', '--max-pages', '5'], () => ({
        status_code: 0, message: 'success', data: { personalVideos: [video(0), video(1)], total: '5', hasMore: true },
    }));
    assert.equal(stuck.code, 0, 'material-detail reads by id: the same page again finds nothing new and ends at --max-pages');
    assert.equal(stuck.json().complete, false);
    assert.equal(stuck.json().pagesRead, 5);
    // hasMore true with nothing on the page cannot be read on
    const hollow = await detail(['--type', 'video', '--id', V0], () => ({ status_code: 0, message: 'success', data: { personalVideos: [], total: '0', hasMore: true } }));
    assert.equal(hollow.code, 1);
    assert.match(hollow.err, /SCHEMA_MISMATCH.*hasMore.*no rows/);
});

test('material-detail: a listing whose pages repeat rows has not reached its end — found:false is "not shown", complete:false, and repeatedRows says why (raising --max-pages would not help); an honest listing has no such key', async () => {
    const rows = Array.from({ length: 80 }, (_, i) => video(i + 1));
    // page 1 is rows 1..50; page 2 answers rows 1..30 AGAIN and says there is nothing more: 80 rows in all, and row 80 was never shown
    const shifted = ({ url }) => {
        const page = Number(url.searchParams.get('page'));
        const size = Number(url.searchParams.get('pageSize'));
        return { status_code: 0, message: 'success', data: { personalVideos: page === 2 ? rows.slice(0, 30) : rows.slice((page - 1) * size, page * size), total: '80', hasMore: page < 2, isHitWhiteList: false } };
    };
    const r = await detail(['--type', 'video', '--id', video(80).materialId], shifted);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([r.json().found, r.json().complete, r.json().pagesRead, r.json().rowsRead, r.json().repeatedRows], [false, false, 2, 80, 30]);
    const found = await detail(['--type', 'video', '--id', video(1).materialId], shifted);
    assert.deepEqual([found.json().found, found.json().repeatedRows], [true, undefined], 'found on page 1: the repeat was never read');
    const honest = await detail(['--type', 'video', '--id', video(80).materialId], library('video', rows, { reads: [] }));
    assert.deepEqual([honest.json().found, honest.json().complete, honest.json().repeatedRows], [true, true, undefined]);
    const absent = await detail(['--type', 'video', '--id', '1000000000000000999'], library('video', rows, { reads: [] }));
    assert.deepEqual([absent.json().found, absent.json().complete, absent.json().repeatedRows], [false, true, undefined]);
    assert.match(materialDetail.help, /repeatedRows/);
});

test('material-detail: usage errors come before a transport exists — no request, nothing made', async () => {
    const dead = () => { throw new Error('must not send'); };
    const cases = [
        [['--id', V0], '--type must be video, image or atlas'], [['--type', 'gif', '--id', V0], '--type must be video, image or atlas'],
        [['--type', 'constructor', '--id', V0], '--type must be video, image or atlas'], [['--type', '__proto__', '--id', V0], '--type must be video, image or atlas'], [['--type', 'toString', '--id', V0], '--type must be video, image or atlas'],
        [['--type', 'video'], '--id is required'], [['--type', 'video', '--id', 'abc'], '--id must be digits'], [['--type', 'video', '--id', '12x'], '--id must be digits'],
        [['--type', 'video', '--id', V0, '--page-size', '51'], '--page-size must be at most 50'], [['--type', 'video', '--id', V0, '--page-size', '0'], 'positive integer'],
        [['--type', 'video', '--id', V0, '--max-pages', '-1'], 'positive integer'], [['--type', 'video', '--id', V0, '--aavid', 'abc'], '--aavid must be digits'],
        [['--type', 'video', '--id', V0, '--bogus'], 'unknown option'], [['--type', 'video', '--id', V0, '--limit', '3'], 'unknown option'],
    ];
    for (const [argv, words] of cases) {
        const r = await detail(argv, dead, { expectMade: 0 });
        assert.equal(r.code, 2, `${argv.join(' ')} → ${r.err}`);
        assert.ok(r.err.includes(words), `${argv.join(' ')}: ${r.err}`);
        assert.deepEqual(r.factory.sent, []);
    }
    const first = await detail(['--aavid', 'abc'], dead, { expectMade: 0 });
    assert.match(first.err, /--aavid must be digits/, 'the account option is checked first');
});

test('material-detail over HTTP: the same GET through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: AAVID, gfversion: GFVERSION } });
    const rows = [video(1)];
    const fetch = fakeFetch(({ url }) => ({ status_code: 0, message: 'success', data: { personalVideos: rows, total: '1', hasMore: false, isHitWhiteList: false, _p: url.pathname } }));
    const ok = await runHttp(['qianchuan', 'material-detail', '--type', 'video', '--id', rows[0].materialId, '--transport', 'http', '--session-file', file], { fetch, extra: { commands: { qianchuan: { 'material-detail': materialDetail } } } });
    assert.equal(ok.code, 0, ok.err);
    assert.equal(fetch.calls.length, 1);
    const u = new URL(fetch.calls[0].url);
    assert.equal(u.origin + u.pathname, `https://qianchuan.jinritemai.com${LIST.video}`);
    assert.equal(fetch.calls[0].method, 'GET');
    assert.equal(u.searchParams.get('page'), '1');
    assert.equal(u.searchParams.get('aavid'), AAVID);
    assert.equal(ok.json().found, true);
    const empty = fakeFetch(() => new Response('', { status: 200 }));
    const bad = await runHttp(['qianchuan', 'material-detail', '--type', 'video', '--id', rows[0].materialId, '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: { qianchuan: { 'material-detail': materialDetail } } } });
    assert.equal(bad.code, 1);
    assert.match(bad.err, /\[SCHEMA_MISMATCH\].*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(empty.calls.length, 1, 'no retry');
});

// ------------------------------------------------------------------------------------------------ material-tags

const tag = (n, over = {}) => ({ tagId: `${9000 + n}`, tagName: `测试标签${n}`, ...over });
const tagAnswer = (rows, total = String(Array.isArray(rows) ? rows.length : 0)) => ({ status_code: 0, message: 'success', data: { tags: rows, total } });

test('material-tags: the page\'s request (page, pageSize, orderBy 2, the account) and rows as the platform sends them (no row has been seen: none is projected)', async () => {
    const rows = [tag(1), tag(2, { createTime: '2026-09-20' })];
    const r = await tags([], () => tagAnswer(rows));
    assert.equal(r.code, 0, r.err);
    assert.equal(r.factory.sent.length, 1);
    const s = r.factory.sent[0];
    assert.equal(s.method, 'GET');
    assert.equal(s.path, TAGS);
    assert.deepEqual(s.query, { page: '1', pageSize: '100', orderBy: '2', aavid: AAVID, gfversion: GFVERSION }, 'the captured request, and no tagName filter (only front-end code shows it)');
    assert.equal(s.body, null);
    const res = r.json();
    assert.deepEqual([res.command, res.total, res.returned, res.complete, res.pages, res.addDisabledAt], ['material-tags', 2, 2, true, 1, 500]);
    assert.deepEqual(res.rows, rows);
});

test('material-tags: --help does not claim an order the evidence does not show — orderBy=2 as the page sends it, no sort field, so the order of the rows is the platform\'s own', async () => {
    const r = await tags(['--help'], () => tagAnswer([]), { expectMade: 0 });
    assert.equal(r.code, 0);
    const flat = r.out.replace(/\s+/g, ' ');
    assert.doesNotMatch(flat, /newest/i);
    assert.match(flat, /orderBy=2 as the page sends it \(the 标签管理 page maps orderBy 2 to descending\) and no sort field, so the order of the rows is the platform's own and is not claimed/);
});

test('material-tags: a legit empty library (the captured answer) is an empty, complete result', async () => {
    const r = await tags([], () => tagAnswer([]));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([r.json().rows, r.json().total, r.json().returned, r.json().complete], [[], 0, 0, true]);
});

test('material-tags: an answer that is not the shape seen is SCHEMA_MISMATCH (one request, nothing on stdout)', async () => {
    const answers = {
        'data missing': { status_code: 0, message: 'success' }, 'tags missing': { status_code: 0, data: { total: '0' } }, 'tags null': tagAnswer(null), 'tags is an object': { status_code: 0, data: { tags: {}, total: '0' } },
        'row that is not an object': tagAnswer(['x'], '1'), 'row is null': tagAnswer([null], '1'), 'row is an empty object': tagAnswer([{}], '1'), 'total missing': { status_code: 0, data: { tags: [] } }, 'total malformed': tagAnswer([], 'many'),
        'total negative': tagAnswer([], '-1'),
    };
    for (const [name, a] of Object.entries(answers)) {
        const r = await tags([], () => a);
        assert.equal(r.code, 1, name);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, name);
        assert.equal(r.out, '', name);
        assert.equal(r.factory.sent.length, 1, name);
    }
});

test('material-tags: business error passes through, login words 77, a wall 76', async () => {
    const business = await tags([], () => ({ status_code: 2001, message: '服务器开小差' }));
    assert.equal(business.code, 1);
    assert.match(business.err, /\[PLATFORM_ERROR\].*status_code 2001 — 服务器开小差/);
    assert.equal((await tags([], () => ({ status_code: 40101, message: '请重新登录' }))).code, 77);
    assert.equal((await tags([], () => raw({ sent: true, status: 429, text: '{}', headerNames: [] }))).code, 76);
});

test('material-tags: several pages by the platform\'s total, a short page, --limit, --max-pages, a page that repeats the first row, more rows than the total', async () => {
    const all = Array.from({ length: 5 }, (_, i) => tag(i + 1));
    const paged = (n) => ({ url }) => {
        const page = Number(url.searchParams.get('page'));
        const size = Number(url.searchParams.get('pageSize'));
        return tagAnswer(all.slice((page - 1) * size, page * size), String(n));
    };
    const pages = await tags(['--page-size', '2'], paged(5));
    assert.equal(pages.code, 0, pages.err);
    assert.deepEqual(pages.factory.sent.map((s) => s.query.page), ['1', '2', '3']);
    assert.deepEqual([pages.json().returned, pages.json().total, pages.json().complete, pages.json().pages], [5, 5, true, 3]);
    const limited = await tags(['--page-size', '2', '--limit', '3'], paged(5));
    assert.deepEqual([limited.json().returned, limited.json().complete, limited.factory.sent.length], [3, false, 2], '--limit stops the reading early and marks it incomplete');
    const capped = await tags(['--page-size', '2', '--max-pages', '1'], paged(5));
    assert.deepEqual([capped.json().returned, capped.json().complete, capped.json().pages], [2, false, 1]);
    const stuck = await tags(['--page-size', '2'], () => tagAnswer([tag(1), tag(2)], '5'));
    assert.equal(stuck.code, 1);
    assert.match(stuck.err, /SCHEMA_MISMATCH.*opens with the same first row as page 1/);
    const over = await tags(['--page-size', '5'], () => tagAnswer(all, '3'));
    assert.equal(over.code, 0);
    assert.deepEqual(over.json().totalExceeded, { reported: 3, returned: 5 });
    assert.equal(over.json().complete, false, 'more rows than the answer\'s own total is a contradiction, not a complete read');
});

test('material-tags: usage errors come before a transport exists', async () => {
    const dead = () => { throw new Error('must not send'); };
    for (const [argv, words] of [
        [['--page-size', '101'], '--page-size must be at most 100'], [['--page-size', '0'], 'positive integer'], [['--limit', 'x'], 'positive integer'], [['--max-pages', '0'], 'positive integer'],
        [['--aavid', 'abc'], '--aavid must be digits'], [['--name', 'x'], 'unknown option'], [['--bogus'], 'unknown option'],
    ]) {
        const r = await tags(argv, dead, { expectMade: 0 });
        assert.equal(r.code, 2, `${argv.join(' ')} → ${r.err}`);
        assert.ok(r.err.includes(words), `${argv.join(' ')}: ${r.err}`);
        assert.deepEqual(r.factory.sent, []);
    }
});

test('material-tags: --raw is the same rows; a lost connection is reported and the transport is closed', async () => {
    const rows = [tag(1)];
    assert.deepEqual((await tags(['--raw'], () => tagAnswer(rows))).json().rows, rows);
    const lost = await tags([], () => { throw lostConnection(); });
    assert.equal(lost.code, 1);
    assert.equal(lost.out, '');
});

test('material-tags over HTTP: the same GET through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: AAVID, gfversion: GFVERSION } });
    const fetch = fakeFetch(() => tagAnswer([tag(1)]));
    const extra = { commands: { qianchuan: { 'material-tags': materialTags } } };
    const ok = await runHttp(['qianchuan', 'material-tags', '--transport', 'http', '--session-file', file], { fetch, extra });
    assert.equal(ok.code, 0, ok.err);
    assert.equal(fetch.calls.length, 1);
    const u = new URL(fetch.calls[0].url);
    assert.equal(u.origin + u.pathname, `https://qianchuan.jinritemai.com${TAGS}`);
    assert.deepEqual(Object.fromEntries(u.searchParams), { page: '1', pageSize: '100', orderBy: '2', aavid: AAVID, gfversion: GFVERSION });
    const empty = fakeFetch(() => new Response('', { status: 200 }));
    const bad = await runHttp(['qianchuan', 'material-tags', '--transport', 'http', '--session-file', file], { fetch: empty, extra });
    assert.equal(bad.code, 1);
    assert.match(bad.err, /\[SCHEMA_MISMATCH\].*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(empty.calls.length, 1, 'no retry');
});
