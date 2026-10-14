import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AUDIO, QC_PATHS } from '../src/commands/qianchuan/vod-protocol.mjs';
import { parseBindAnswer } from '../src/commands/qianchuan/asset-upload-video.mjs';
import {
    AUDIO_LIST_PATH, audioFacts, audioListQuery, audioListRequest, audioPage, audioRowSummary, audioRowView, audioTypeRefusal, freshAudioRows, observeAudioBind,
    parseAudioBindAnswer, readAudioPage, readAudioWindow, rowsWithAudioId,
} from '../src/commands/qianchuan/audio-library.mjs';
import { AAVID, GFVERSION, audioRow } from './media-platform.mjs';

// The 千川 audio library ("我的音频"), the list `get-my-audio-list` and what the upload command makes of it. Everything here is read from the saved page code (media-spec-A 4.5 and 5.1,
// media-spec-B 4A and 5A — two independent offline readings) and read for real three times (2026-10-14: an EMPTY list, no row seen): the request is `GET …/library/get-my-audio-list` with {page, limit: 20, file_name?, source?}, the
// answer `{ status_code, message, data: { data: [row…], pageInfo: { hasMore } } }`, and the only row keys the page reads are audioId (the VOD Vid), fileName and source (45 = a local upload). Any
// other key of a row is unknown, so a row is shown with the keys it has and no more. The audio library has no rename, tag, delete or detail request in any saved bundle.

const account = { aavid: AAVID, gfversion: GFVERSION };
const names = (request) => request.headers.map(([name]) => name);

test('the constants of the audio library: the page asks for 20 rows, a local upload is source 45 and so is the material platform of the bind; the paths are the ones of the saved code', () => {
    assert.deepEqual(AUDIO, { pageSize: 20, sourceLocal: 45, materialPlatform: 45 });
    assert.ok(Object.isFrozen(AUDIO));
    assert.equal(AUDIO_LIST_PATH, '/ad/api/creation/v1/library/get-my-audio-list');
    assert.equal(AUDIO_LIST_PATH, QC_PATHS.audioList);
    assert.equal(QC_PATHS.bindAudio, '/ad/api/creation/v1/library/bind-audio-to-owner');
});

test('the query of the list is the page\'s own {page, limit, file_name?, source?}: the two filters are left out when empty, everything is text, and no page is asked for more than 20 rows', () => {
    assert.deepEqual(audioListQuery({ page: 1 }), { page: '1', limit: '20' });
    assert.deepEqual(audioListQuery({ page: 3, fileName: '测试音频', source: 45 }), { page: '3', limit: '20', file_name: '测试音频', source: '45' });
    assert.deepEqual(Object.keys(audioListQuery({ page: 3, fileName: 'a', source: 45 })), ['page', 'limit', 'file_name', 'source']);
    assert.deepEqual(audioListQuery({ page: 2, fileName: '', source: undefined, pageSize: 7 }), { page: '2', limit: '7' });
    assert.deepEqual(audioListQuery({ page: 2, fileName: undefined, source: null }), { page: '2', limit: '20' });
    for (const bad of [{ page: 0 }, { page: 1.5 }, { page: '1' }, { page: 1, pageSize: 21 }, { page: 1, pageSize: 0 }, { page: 1, source: 'x'.repeat(3) }]) {
        assert.throws(() => audioListQuery(bad), TypeError, JSON.stringify(bad));
    }
});

test('the request of one page: a GET on the page\'s path with the account\'s aavid and gfversion after the page\'s own keys, signed the way the page\'s request layer signs (qc-date, qc-key, qc-auth), no body', () => {
    const request = audioListRequest(account, { page: 2, fileName: '甲', source: 45 });
    assert.equal(request.method, 'GET');
    const url = new URL(request.url);
    assert.equal(url.pathname, AUDIO_LIST_PATH);
    assert.deepEqual([...url.searchParams.keys()], ['page', 'limit', 'file_name', 'source', 'aavid', 'gfversion']);
    assert.deepEqual(Object.fromEntries(url.searchParams), { page: '2', limit: '20', file_name: '甲', source: '45', aavid: AAVID, gfversion: GFVERSION });
    assert.deepEqual(names(request), ['qc-date', 'qc-key', 'qc-auth']);
    assert.equal(request.body, null);
});

const answer = (rows, hasMore = false) => ({ status_code: 0, message: 'success', data: { data: rows, pageInfo: { hasMore } } });

test('one answer is read in the shape the page destructures — data.data is the rows, data.pageInfo.hasMore the end — and an answer of any other shape is SCHEMA_MISMATCH, never an empty library', () => {
    const rows = [audioRow(1), audioRow(2)];
    assert.deepEqual(audioPage(answer(rows, true), 'page 1'), { list: rows, hasMore: true });
    assert.deepEqual(audioPage(answer([], false), 'page 1'), { list: [], hasMore: false });
    const broken = [
        [{ status_code: 0 }, /"data" is missing, not an object/],
        [{ status_code: 0, data: [] }, /"data" is a list, not an object/],
        [{ status_code: 0, data: {} }, /"data" is missing, not a list/],
        [{ status_code: 0, data: { data: {} , pageInfo: { hasMore: false } } }, /"data" is an object, not a list/],
        [{ status_code: 0, data: { data: [] } }, /"pageInfo" is missing, not an object/],
        [{ status_code: 0, data: { data: [], pageInfo: [] } }, /"pageInfo" is a list, not an object/],
        [{ status_code: 0, data: { data: [], pageInfo: {} } }, /"hasMore" is missing, not true\/false/],
        [{ status_code: 0, data: { data: [], pageInfo: { hasMore: 'false' } } }, /"hasMore" is a string, not true\/false/],
        [answer([{ fileName: 'x.mp3', source: 45 }]), /row 0 of "data" has no audioId/],
        [answer([audioRow(1), null]), /row 1 of "data" has no audioId/],
        [answer([audioRow(1, { audioId: '' })]), /row 0 of "data" has no audioId/],
        [answer([audioRow(1, { audioId: 12345 })]), /row 0 .*audioId is a number, not text/],
        [answer([audioRow(1, { audioId: { id: 1 } })]), /row 0 .*audioId is an object, not text/],
    ];
    for (const [json, match] of broken) {
        assert.throws(() => audioPage(json, 'page 1'), (err) => err.code === 'SCHEMA_MISMATCH' && match.test(err.message) && /page 1/.test(err.message), JSON.stringify(json).slice(0, 80));
    }
});

test('the facts of a row: its audioId (the VOD Vid), its fileName and its source — the three keys the page reads; a key the row lacks is null, not made up', () => {
    assert.deepEqual(audioFacts(audioRow(1), 'row'), { audioId: 'v0d00fg1000000audio0001', fileName: '测试音频1.mp3', source: 45 });
    assert.deepEqual(audioFacts({ audioId: 'v1' }, 'row'), { audioId: 'v1', fileName: null, source: null });
    assert.deepEqual(audioFacts({ audioId: 'v1', fileName: 7, source: '147' }, 'row'), { audioId: 'v1', fileName: null, source: '147' });
    assert.throws(() => audioFacts({ fileName: 'x' }, 'row 4'), (err) => err.code === 'SCHEMA_MISMATCH' && /row 4/.test(err.message));
});

test('a row is shown with the keys it has — the platform\'s order, nulls kept, nothing invented — and every URL in it is replaced, at any depth (a play address can carry a signature)', () => {
    const row = {
        audioId: 'v1', fileName: '甲.mp3', source: 45, duration: '30.00', audioUrl: 'https://example.invalid/a.mp3?sign=abc', imageUrl: 'http://example.invalid/i.png', note: null,
        extra: { list: ['https://example.invalid/b.mp3', 'plain'], n: 1, ok: true }, text: 'see https://example.invalid/x?y=1 inside',
    };
    const view = audioRowView(row);
    assert.deepEqual(Object.keys(view), Object.keys(row), 'the same keys in the same order');
    assert.deepEqual(view, {
        audioId: 'v1', fileName: '甲.mp3', source: 45, duration: '30.00', audioUrl: '<url omitted>', imageUrl: '<url omitted>', note: null,
        extra: { list: ['<url omitted>', 'plain'], n: 1, ok: true }, text: 'see <url omitted> inside',
    });
    assert.deepEqual(audioRowView({ audioId: 'v1' }), { audioId: 'v1' }, 'no column the row does not have');
    assert.notEqual(audioRowView(row).extra, row.extra, 'a copy: the row read is not changed');
    assert.equal(row.audioUrl, 'https://example.invalid/a.mp3?sign=abc');
    assert.deepEqual(audioRowSummary(audioRow(1)), audioRowView(audioRow(1)));
});

// ---- the window: pages of the list read one after another ----------------------------------------------------------------------------

/** A transport that answers the list from `rows`, 20 a page (or `size`), and keeps what it was asked. */
function listTransport(rows, { size = 20, hook = null } = {}) {
    const asked = [];
    return {
        asked,
        async request(request) {
            const url = new URL(request.url);
            const q = Object.fromEntries(url.searchParams);
            asked.push({ path: url.pathname, query: q, headers: names(request) });
            const hooked = hook?.(q);
            const body = hooked !== undefined ? hooked : (() => {
                const page = Number(q.page);
                return answer(rows.slice((page - 1) * size, page * size), page * size < rows.length);
            })();
            return { sent: true, status: 200, text: JSON.stringify(body), headerNames: ['content-type'], contentType: 'application/json', responseURL: request.url };
        },
    };
}
const many = (n) => Array.from({ length: n }, (_, i) => audioRow(i + 1));

test('one page is read with the page\'s request and checked against the contract', async () => {
    const t = listTransport(many(3));
    const page = await readAudioPage(t, account, { page: 1 });
    assert.deepEqual([page.list.length, page.hasMore], [3, false]);
    assert.deepEqual(t.asked[0].query, { page: '1', limit: '20', aavid: AAVID, gfversion: GFVERSION });
    await assert.rejects(readAudioPage(listTransport([], { hook: () => ({ status_code: 0, data: { data: 'x' } }) }), account, { page: 1 }), (err) => err.code === 'SCHEMA_MISMATCH');
});

test('the window reads pages one after another to the end the platform names, keeps the rows in the platform\'s order, and says it is complete only then; each page is recorded without a value', async () => {
    const t = listTransport(many(45));
    const records = [];
    const window = await readAudioWindow(t, account, { name: 'x', maxPages: 5, record: (r) => records.push(r) });
    assert.deepEqual([window.rows.length, window.pages, window.complete, window.repeated], [45, 3, true, 0]);
    assert.deepEqual(window.rows.map((r) => r.audioId), many(45).map((r) => r.audioId));
    assert.deepEqual(t.asked.map((a) => a.query.page), ['1', '2', '3']);
    assert.deepEqual(records.map((r) => r.rows), [20, 20, 5]);
    assert.deepEqual(records[0], {
        method: 'GET', host: 'qianchuan', path: AUDIO_LIST_PATH, queryKeys: ['page', 'limit', 'aavid', 'gfversion'], headerNames: ['qc-date', 'qc-key', 'qc-auth'],
        body: { kind: 'none' }, writeLike: false, left: true, outcome: 'ok', rows: 20,
    });
    assert.ok(!JSON.stringify(records).includes(AAVID), 'no value of the query in a record');
});

test('the window stops at maxPages and is then NOT complete; the default is three pages', async () => {
    const t = listTransport(many(100));
    const window = await readAudioWindow(t, account, { name: 'x', maxPages: 2 });
    assert.deepEqual([window.rows.length, window.pages, window.complete], [40, 2, false]);
    const dflt = await readAudioWindow(listTransport(many(100)), account, { name: 'x' });
    assert.deepEqual([dflt.pages, dflt.complete], [3, false]);
});

test('the library is read as a whole by default; with search the page\'s own search is used — file_name is the name, source is 45 — so that a big library is not paged through to find one row', async () => {
    const whole = listTransport(many(3));
    const first = await readAudioWindow(whole, account, { name: '甲.mp3' });
    assert.deepEqual(Object.keys(whole.asked[0].query), ['page', 'limit', 'aavid', 'gfversion']);
    assert.equal(first.searched, false);
    const explicit = listTransport(many(3));
    await readAudioWindow(explicit, account, { name: '甲.mp3', search: false });
    assert.deepEqual(Object.keys(explicit.asked[0].query), ['page', 'limit', 'aavid', 'gfversion']);
    const searched = listTransport(many(3));
    const records = [];
    const window = await readAudioWindow(searched, account, { name: '甲.mp3', search: true, record: (r) => records.push(r) });
    assert.deepEqual(searched.asked[0].query, { page: '1', limit: '20', file_name: '甲.mp3', source: '45', aavid: AAVID, gfversion: GFVERSION });
    assert.deepEqual(records[0].queryKeys, ['page', 'limit', 'file_name', 'source', 'aavid', 'gfversion']);
    assert.equal(window.searched, true);
});

test('a row that comes on two pages is counted, and the window is then not complete (the list shifted while it was read); "there is more" on an empty page is SCHEMA_MISMATCH', async () => {
    const rows = [...many(20), audioRow(3)];
    const window = await readAudioWindow(listTransport(rows), account, { name: 'x', maxPages: 3 });
    assert.deepEqual([window.rows.length, window.repeated, window.complete], [21, 1, false]);
    const liar = listTransport([], { hook: (q) => (q.page === '1' ? answer(many(20), true) : answer([], true)) });
    await assert.rejects(readAudioWindow(liar, account, { name: 'x', maxPages: 3 }), (err) => err.code === 'SCHEMA_MISMATCH' && /hasMore.*no rows|no rows/.test(err.message));
});

test('a platform refusal, a broken row and an unreadable answer end the window with the error, and the pages already recorded stay recorded', async () => {
    const records = [];
    const t = listTransport(many(30), { hook: (q) => (q.page === '2' ? { status_code: 40001, message: 'refused' } : undefined) });
    await assert.rejects(readAudioWindow(t, account, { name: 'x', maxPages: 3, record: (r) => records.push(r) }), (err) => err.code === 'PLATFORM_ERROR');
    assert.equal(records.length, 1);
    const bad = listTransport([], { hook: () => answer([{ fileName: 'x' }]) });
    await assert.rejects(readAudioWindow(bad, account, { name: 'x' }), (err) => err.code === 'SCHEMA_MISMATCH');
});

// ---- the bind, the row it makes, and what the read-back can prove -----------------------------------------------------------------

const windowOf = (rows, over = {}) => ({ rows, pages: 1, complete: true, repeated: 0, searched: false, ...over });

test('the rows that carry an audio id, and the ones that are new after the bind: a row has no id of its own besides the Vid, so "new" is a row more than there were before', () => {
    const rows = [audioRow(1), audioRow(2, { audioId: 'VID-A' }), audioRow(3)];
    assert.deepEqual(rowsWithAudioId(rows, 'VID-A').map((r) => r.fileName), ['测试音频2.mp3']);
    assert.deepEqual(rowsWithAudioId(rows, 'VID-B'), []);
    const before = windowOf([audioRow(1)]);
    assert.deepEqual(freshAudioRows(before, windowOf([audioRow(9, { audioId: 'VID-A' }), audioRow(1)]), 'VID-A').map((r) => r.audioId), ['VID-A']);
    assert.deepEqual(freshAudioRows(before, windowOf([audioRow(1)]), 'VID-A'), []);
    const had = windowOf([audioRow(7, { audioId: 'VID-A' })]);
    assert.deepEqual(freshAudioRows(had, windowOf([audioRow(7, { audioId: 'VID-A' })]), 'VID-A'), [], 'the row that was there before is not new');
    assert.equal(freshAudioRows(had, windowOf([audioRow(7, { audioId: 'VID-A' }), audioRow(8, { audioId: 'VID-A' })]), 'VID-A').length, 1, 'a second row with the id is');
});

test('what the read-back sees: exactly one new row with the Vid and the asked name is "in-library"; another name is said; two rows, none, and a window that did not reach the end are each said in words', () => {
    const before = windowOf([audioRow(1)]);
    const mk = (rows, over) => observeAudioBind({ before, after: windowOf(rows, over), vid: 'VID-A', name: '甲.mp3' });
    const good = mk([audioRow(9, { audioId: 'VID-A', fileName: '甲.mp3' })], { searched: true });
    assert.equal(good.value, 'in-library');
    assert.deepEqual(good.row, audioRowView(audioRow(9, { audioId: 'VID-A', fileName: '甲.mp3' })));
    assert.deepEqual(good.window, { pages: 1, complete: true, searched: true });
    assert.equal(mk([audioRow(9, { audioId: 'VID-A', fileName: '乙.mp3' })]).value, 'in-library (but its name is not the requested one)');
    assert.equal(mk([audioRow(9, { audioId: 'VID-A', fileName: undefined })]).value, 'in-library (but its name is not the requested one)');
    const two = mk([audioRow(9, { audioId: 'VID-A', fileName: '甲.mp3' }), audioRow(8, { audioId: 'VID-A', fileName: '甲.mp3' })]);
    assert.equal(two.value, '(2 new rows carry the uploaded audio id)');
    assert.equal(two.row, null);
    assert.equal(mk([audioRow(1)]).value, '(no new row with the uploaded audio id in the rows read)');
    assert.equal(mk([audioRow(1)], { complete: false }).value, '(not seen: the rows read did not reach the end of the library)');
    assert.deepEqual(mk([audioRow(1)], { repeated: 2, complete: false }).window, { pages: 1, complete: false, repeatedRows: 2, searched: false });
});

test('the answer of the bind: the page reads status_code and nothing else (the toast 音频绑定成功), so a message is not read — unlike the video bind, which reads message "success"', () => {
    const options = { expectedIds: ['new-video'], endpointName: 'bind-audio-to-owner', envelope: { status_code: 0, message: 'fail', data: {} } };
    const audio = parseAudioBindAnswer({ list: 'whatever' }, options);
    assert.deepEqual(audio.anomalies, [], 'the data of the answer is not read at all');
    assert.notEqual(audio.trustworthy, false);
    const video = parseBindAnswer({}, options);
    assert.equal(video.trustworthy, false, 'the video bind does read the message');
    assert.match(video.anomalies.join(' '), /not "success"/);
    assert.deepEqual(parseAudioBindAnswer({}, { ...options, envelope: { status_code: 0, message: 'success' } }).anomalies, []);
    assert.deepEqual(parseAudioBindAnswer({}, { ...options, envelope: { status_code: 0 } }).anomalies, []);
});

test('--type audio of the commands that change, name or read one material is refused in the tool\'s words — nothing in the saved page code does any of that for an audio', () => {
    for (const command of ['material-rename', 'material-tags-set', 'material-delete']) {
        const err = audioTypeRefusal(command);
        assert.equal(err.code, 'USAGE', command);
        assert.match(err.message, /--type audio: no such request exists in the page code; the audio library cannot be changed from the tool/, command);
        assert.match(err.hint, /asset-upload-audio/, command);
    }
    const detail = audioTypeRefusal('material-detail');
    assert.match(detail.message, /--type audio: no such request exists in the page code; the audio library cannot be changed from the tool/);
    assert.match(detail.hint, /qianchuan materials --type audio/);
    assert.throws(() => audioTypeRefusal('materials'), TypeError, 'only the four commands that take one material');
});

test('a row nested deeper than the view goes is cut, not followed without end', () => {
    let deep = { leaf: 'x' };
    for (let i = 0; i < 20; i += 1) deep = { next: deep };
    const text = JSON.stringify(audioRowView({ audioId: 'v1', deep }));
    assert.ok(text.includes('<nested too deep>'));
    assert.ok(!text.includes('"leaf"'));
});
