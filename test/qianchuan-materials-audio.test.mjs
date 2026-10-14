import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as materials from '../src/commands/qianchuan/materials.mjs';
import { AAVID, GFVERSION, PATHS, audioRow, freshMedia, goMedia } from './media-platform.mjs';

// `qianchuan materials --type audio` (read only): the account's 我的音频, the list the saved page code reads (`get-my-audio-list`, 20 rows a page at most, the platform's order). EVIDENCE: built from
// saved page code (media-spec-A 5.1, media-spec-B 5A), read for real three times on 2026-10-14 (an empty list). A row is shown with the keys it has and no more, with every address in it replaced; --raw keeps the row as
// sent. The audio library has no metrics window, no total and no order parameter, so the result has none of them.

const run = (argv, state = freshMedia(), options = {}) => goMedia(materials, 'materials', ['--type', 'audio', ...argv], state, {}, options);
const many = (n) => Array.from({ length: n }, (_, i) => audioRow(i + 1));

test('the help names the audio type, its page size, its order and its evidence; video stays the default', () => {
    assert.match(materials.help, /--type <t>\s+video \(default\) \| image \| audio/);
    assert.match(materials.help, /audio/);
    assert.match(materials.help, /20 rows/);
    assert.match(materials.help, /saved page code/);
    assert.match(materials.help, /read for real/i);
});

test('the list is one signed GET of the page\'s path with the page\'s own query, and the rows come back with the keys the platform sent and no more', async () => {
    const state = freshMedia({ audios: [audioRow(2, { audioUrl: 'https://example.invalid/a.mp3?sign=abc', tagList: ['本地音频'] }), audioRow(1)] });
    const r = await run([], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.qc, [`GET ${PATHS.audioList}`]);
    const sent = r.factory.sent[0];
    assert.deepEqual(sent.query, { page: '1', limit: '20', aavid: AAVID, gfversion: GFVERSION });
    assert.deepEqual(sent.headers.map(([name]) => name), ['qc-date', 'qc-key', 'qc-auth']);
    const res = r.json();
    assert.deepEqual([res.site, res.command, res.type, res.total, res.returned, res.complete, res.pages], ['qianchuan', 'materials', 'audio', 2, 2, true, 1]);
    assert.equal(res.metricsWindow, undefined, 'an audio list has no metrics window');
    assert.equal(res.reportedTotal, undefined, 'and no total of its own');
    assert.deepEqual(res.rows, [
        { audioId: 'v0d00fg1000000audio0002', fileName: '测试音频2.mp3', source: 45, duration: '30.00', audioUrl: '<url omitted>', tagList: ['本地音频'] },
        { audioId: 'v0d00fg1000000audio0001', fileName: '测试音频1.mp3', source: 45, duration: '30.00' },
    ]);
});

test('--raw keeps every row as the platform sent it, addresses included', async () => {
    const state = freshMedia({ audios: [audioRow(1, { audioUrl: 'https://example.invalid/a.mp3?sign=abc' })] });
    const r = await run(['--raw'], state);
    assert.equal(r.json().rows[0].audioUrl, 'https://example.invalid/a.mp3?sign=abc');
});

test('paging: 20 rows a page, the read ends when the platform says there is no more; --limit, --max-pages and --page-size shape it; the page size is at most 20', async () => {
    const a = await run([], freshMedia({ audios: many(45) }));
    assert.deepEqual(a.factory.sent.map((s) => s.query.page), ['1', '2', '3']);
    assert.deepEqual([a.json().returned, a.json().complete, a.json().pages], [45, true, 3]);
    const b = await run(['--limit', '25'], freshMedia({ audios: many(45) }));
    assert.deepEqual(b.factory.sent.map((s) => s.query.page), ['1', '2']);
    assert.deepEqual([b.json().returned, b.json().complete], [25, false]);
    const c = await run(['--max-pages', '1'], freshMedia({ audios: many(45) }));
    assert.deepEqual([c.json().returned, c.json().complete], [20, false]);
    const d = await run(['--page-size', '7'], freshMedia({ audios: many(10) }));
    assert.deepEqual(d.factory.sent.map((s) => [s.query.page, s.query.limit]), [['1', '7'], ['2', '7']]);
    assert.equal(d.json().returned, 10);
    const e = await run(['--page-size', '21'], freshMedia(), { expectMade: 0 });
    assert.equal(e.code, 2);
    assert.match(e.err, /--page-size must be at most 20/);
    assert.deepEqual(e.qc, []);
});

test('--fields picks columns of the rows the platform sent, and a row seen twice makes the read incomplete', async () => {
    const a = await run(['--fields', 'audioId,fileName'], freshMedia({ audios: many(2) }));
    assert.equal(a.code, 0, a.err);
    assert.deepEqual(a.json().rows, [{ audioId: 'v0d00fg1000000audio0001', fileName: '测试音频1.mp3' }, { audioId: 'v0d00fg1000000audio0002', fileName: '测试音频2.mp3' }]);
    const rows = [...many(20), audioRow(3)];
    const b = await run([], freshMedia({ audios: rows }));
    assert.equal(b.json().complete, false);
    assert.deepEqual(b.json().duplicateIds, ['v0d00fg1000000audio0003']);
});

test('an answer in another shape is SCHEMA_MISMATCH, not an empty library; a platform refusal is the platform\'s own error', async () => {
    for (const [broken, match] of [
        [{ status_code: 0, message: 'success', data: { rows: [] } }, /SCHEMA_MISMATCH/],
        [{ status_code: 0, message: 'success', data: { data: [], pageInfo: {} } }, /SCHEMA_MISMATCH/],
        [{ status_code: 0, message: 'success', data: { data: [{ fileName: 'x' }], pageInfo: { hasMore: false } } }, /SCHEMA_MISMATCH/],
        [{ status_code: 40001, message: '操作失败' }, /PLATFORM_ERROR/],
    ]) {
        const r = await run([], freshMedia({ listBroken: () => broken }));
        assert.equal(r.code, 1, JSON.stringify(broken));
        assert.match(r.err, match, JSON.stringify(broken));
    }
});

test('there is no HTTP form: --transport http (or DY_TRANSPORT=http) with --type audio is a usage error before anything is made', async () => {
    const a = await run(['--transport', 'http'], freshMedia(), { expectMade: 0 });
    assert.equal(a.code, 2);
    assert.match(a.err, /audio has no HTTP form yet/);
    const b = await run([], freshMedia(), { expectMade: 0, env: { DY_TRANSPORT: 'http' } });
    assert.equal(b.code, 2);
    assert.match(b.err, /audio has no HTTP form yet/);
});

test('--type is video, image or audio: anything else is a usage error that names all three, and the table\'s prototype keys are not types', async () => {
    for (const type of ['gif', 'atlas', 'constructor', '__proto__', 'toString', '']) {
        const r = await goMedia(materials, 'materials', ['--type', type], freshMedia(), {}, { expectMade: 0 });
        assert.equal(r.code, 2, type);
        assert.match(r.err, /--type must be video, image or audio/, type);
    }
});
