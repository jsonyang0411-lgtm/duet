import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as atlases from '../src/commands/qianchuan/material-atlases.mjs';
import * as materialDetail from '../src/commands/qianchuan/material-detail.mjs';
import * as materialRename from '../src/commands/qianchuan/material-rename.mjs';
import {
    MATERIAL_TYPES, atlasPage, atlasQuery, findMaterial, findMaterials, materialFacts, materialTagNames,
} from '../src/commands/qianchuan/material-state.mjs';
import { materialBody } from '../src/commands/qianchuan/materials.mjs';
import { beijingDate } from '../src/read.mjs';
import { SITES } from '../src/sites.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';
import {
    AAVID, GFVERSION, OTHER_SHOP, PATHS, SHOP, assertSigned, atlas, freshState, goWith, lostConnection, materialPlatform, pageFactory, raw, runCommand, seenOf, writesOf,
} from './qianchuan-material-helpers.mjs';

// The 图文 (atlas) library. NO ATLAS LISTING HAS EVER BEEN CAPTURED: the request under test is what the 图文库 page's own code builds (the tools app's index~17.75579972.js
// @52679 / @55423) and the answer is the shape that code reads (personalCarousels, total, hasMore). These tests hold the code to that reading; they are not evidence that the
// platform answers this way. Every id, name and number here is made up.

const A = (n) => atlas(n).materialId;
const LIST = PATHS.list.atlas;
const item = (r, id) => r.json().items.find((it) => it.targetId === id);
const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, new RegExp(`${AAVID}|${SHOP}|${OTHER_SHOP}`));

/** An atlas listing of `rows`, paged like the platform pages it; `state.reads` keeps what was asked; `state.broken` may answer instead. */
function listing(rows, state, { shape = 'hasMore' } = {}) {
    return ({ url }) => {
        const page = Number(url.searchParams.get('page'));
        const size = Number(url.searchParams.get('pageSize'));
        state.reads.push({ path: url.pathname, page, size, query: Object.fromEntries(url.searchParams) });
        if (state.broken) return state.broken({ url, page, size });
        const data = { personalCarousels: rows.slice((page - 1) * size, page * size) };
        if (shape === 'hasMore' || shape === 'both') data.hasMore = page * size < rows.length;
        if (shape === 'total' || shape === 'both') data.total = String(rows.length);
        return { status_code: 0, message: 'success', data };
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
const read = (argv, handler, o) => go(argv, atlases, 'material-atlases', handler, o);

test('the fixture tells its fields apart: every field of an atlas row has its own value, and the rows differ', () => {
    const values = Object.entries(atlas(1)).filter(([k]) => k !== 'images').map(([, v]) => JSON.stringify(v));
    assert.equal(new Set(values).size, values.length, values.join(' | '));
    assert.notEqual(atlas(1).materialId, atlas(2).materialId);
    assert.notEqual(atlas(1).fileName, atlas(2).fileName);
    assert.notEqual(atlas(1).materialId, atlas(1).legoMaterialId);
});

test('THE REQUEST (from the page\'s code): GET personal-carousels-list, the query in the page\'s order — the image request without imageModes, auditStatuses and materialDeliveryStatus — then the account', async () => {
    const state = { reads: [] };
    const r = await read([], listing([atlas(1)], state));
    assert.equal(r.code, 0, r.err);
    assert.equal(r.factory.sent.length, 1);
    const s = r.factory.sent[0];
    assert.equal(s.method, 'GET');
    assert.equal(s.path, '/ad/api/creation/v1/material/personal-carousels-list');
    const start = beijingDate(-7);
    const end = beijingDate(-1);
    const { metrics } = materialBody({ page: 1, pageSize: 20, start, end });
    assert.deepEqual(s.query, {
        page: '1', pageSize: '20', orderBy: '2', field: 'create_time', queryString: '', source: '', tags: '', from: '2', metrics,
        metricsStartTime: `${start} 00:00:00`, metricsEndTime: `${end} 23:59:59`, aavid: AAVID, gfversion: GFVERSION,
    });
    assert.deepEqual(Object.keys(s.query), ['page', 'pageSize', 'orderBy', 'field', 'queryString', 'source', 'tags', 'from', 'metrics', 'metricsStartTime', 'metricsEndTime', 'aavid', 'gfversion']);
    for (const absent of ['imageModes', 'auditStatuses', 'materialDeliveryStatus', 'analysisType']) assert.equal(Object.hasOwn(s.query, absent), false, `the atlas page does not send ${absent}`);
    assert.equal(s.body, null);
    assert.deepEqual(atlasQuery({ page: 3, pageSize: 50, start, end }), {
        page: '3', pageSize: '50', orderBy: '2', field: 'create_time', queryString: '', source: '', tags: '', from: '2', metrics, metricsStartTime: `${start} 00:00:00`, metricsEndTime: `${end} 23:59:59`,
    });
    assert.equal(r.json().metricsWindow.start, start);
});

test('the projection: materialId, fileName, imageCount, hasTags / tags as sent, aigc (a boolean or null), createTime as sent — from rows that differ in every field', async () => {
    const rows = [
        atlas(1, { tags: ['测试标签1', '测试标签2'], aigc: true }),
        atlas(2, { images: [], aigc: 'yes', createTime: '2026-09-20 10:00:00' }),
        atlas(3, { images: undefined, createTime: undefined }),
    ];
    const state = { reads: [] };
    const r = await read([], listing(rows, state));
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual([res.command, res.total, res.returned, res.complete, res.pages], ['material-atlases', 3, 3, true, 1]);
    assert.deepEqual(res.rows, [
        { materialId: A(1), fileName: '测试图文1', imageCount: 1, hasTags: true, tags: ['测试标签1', '测试标签2'], aigc: true, createTime: 1758000001 },
        { materialId: A(2), fileName: '测试图文2', imageCount: 0, hasTags: false, tags: null, aigc: null, createTime: '2026-09-20 10:00:00' },
        { materialId: A(3), fileName: '测试图文3', imageCount: null, hasTags: false, tags: null, aigc: false, createTime: null },
    ]);
    const raws = await read(['--raw'], listing(rows, { reads: [] }));
    assert.deepEqual(raws.json().rows.map((x) => x.materialId), [A(1), A(2), A(3)]);
    assert.equal(raws.json().rows[0].legoMaterialId, atlas(1).legoMaterialId, '--raw keeps every field the platform sent');
});

test('a legit empty answer is an empty, complete result; total-only and hasMore-only answers both end the read', async () => {
    const empty = await read([], listing([], { reads: [] }));
    assert.equal(empty.code, 0, empty.err);
    assert.deepEqual([empty.json().rows, empty.json().total, empty.json().returned, empty.json().complete], [[], 0, 0, true]);
    const rows = [atlas(1), atlas(2), atlas(3)];
    for (const shape of ['hasMore', 'total', 'both']) {
        const r = await read(['--page-size', '2'], listing(rows, { reads: [] }, { shape }));
        assert.equal(r.code, 0, `${shape}: ${r.err}`);
        assert.deepEqual([r.json().returned, r.json().complete, r.json().pages], [3, true, 2], shape);
        assert.equal(r.json().reportedTotal, shape === 'hasMore' ? null : 3, shape);
    }
});

test('an answer that is not the shape the page reads is SCHEMA_MISMATCH (one request, nothing on stdout): list missing / an object / a row without materialId or with a non-text fileName, hasMore not a boolean, no way to know the end, a malformed total', async () => {
    const wrap = (data) => ({ status_code: 0, message: 'success', data });
    const answers = {
        'data missing': { status_code: 0, message: 'success' }, 'list missing': wrap({ total: '0', hasMore: false }), 'list null': wrap({ personalCarousels: null, hasMore: false }),
        'list is an object': wrap({ personalCarousels: {}, hasMore: false }), 'list is text': wrap({ personalCarousels: 'x', hasMore: false }),
        'row is null': wrap({ personalCarousels: [null], hasMore: false }), 'row without materialId': wrap({ personalCarousels: [{ fileName: 'x' }], hasMore: false }),
        'row with an empty materialId': wrap({ personalCarousels: [{ materialId: '', fileName: 'x' }], hasMore: false }),
        'row without fileName': wrap({ personalCarousels: [{ materialId: '1' }], hasMore: false }), 'fileName not text': wrap({ personalCarousels: [{ materialId: '1', fileName: 7 }], hasMore: false }),
        'fileName null': wrap({ personalCarousels: [{ materialId: '1', fileName: null }], hasMore: false }),
        'hasMore is text': wrap({ personalCarousels: [], hasMore: 'false' }), 'hasMore is a number': wrap({ personalCarousels: [], hasMore: 0 }),
        'neither hasMore nor total': wrap({ personalCarousels: [] }), 'total malformed and no hasMore': wrap({ personalCarousels: [], total: 'many' }),
        'total malformed with hasMore': wrap({ personalCarousels: [], total: -1, hasMore: false }),
        'hasMore true over no rows': wrap({ personalCarousels: [], hasMore: true }),
    };
    for (const [name, a] of Object.entries(answers)) {
        const r = await read([], () => a);
        assert.equal(r.code, 1, name);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, name);
        assert.equal(r.out, '', name);
        assert.equal(r.factory.sent.length, 1, name);
    }
    for (const bad of [{}, { data: {} }, { data: { personalCarousels: [] } }]) assert.throws(() => atlasPage(bad, 'x'), /SCHEMA_MISMATCH/, JSON.stringify(bad));
    assert.deepEqual(atlasPage({ data: { personalCarousels: [], total: '0' } }, 'x'), { list: [], reportedTotal: 0, hasMore: null });
    assert.deepEqual(atlasPage({ data: { personalCarousels: [], hasMore: false } }, 'x'), { list: [], reportedTotal: null, hasMore: false });
});

test('a listing that sends only a total and returns more rows than it is a listing that cannot say where it ends: SCHEMA_MISMATCH for the writes\' lookup, an incomplete result (totalExceeded) for the read; with hasMore a smaller total is only a total', async () => {
    const rows = [atlas(1), atlas(2), atlas(3), atlas(4)];
    const capped = () => ({ status_code: 0, message: 'success', data: { personalCarousels: rows, total: '2' } });
    const factory = pageFactory(capped);
    const t = factory.make(SITES.qianchuan);
    await assert.rejects(findMaterials(t, { aavid: AAVID }, 'atlas', ['1000000000000000999'], { pageSize: 50, maxPages: 3 }), /SCHEMA_MISMATCH.*returned 4 rows, more than its own total of 2/);
    t.close();
    const r = await read([], capped);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([r.json().returned, r.json().complete, r.json().totalExceeded], [4, false, { reported: 2, returned: 4 }]);
    // with hasMore the total is only a total (the image list's own total is capped at 200 with more rows behind it)
    const both = () => ({ status_code: 0, message: 'success', data: { personalCarousels: rows, total: '2', hasMore: false } });
    const f2 = pageFactory(both);
    const t2 = f2.make(SITES.qianchuan);
    const found = await findMaterials(t2, { aavid: AAVID }, 'atlas', [A(4)], { pageSize: 50, maxPages: 3 });
    t2.close();
    assert.deepEqual([[...found.rows.keys()], found.complete], [[A(4)], true]);
});

test('paging: several pages by hasMore, a short page, --limit, --max-pages (incomplete), a page that repeats the first row; business error passes through, login words 77, a wall 76', async () => {
    const all = Array.from({ length: 5 }, (_, i) => atlas(i + 1));
    const state = { reads: [] };
    const paged = await read(['--page-size', '2'], listing(all, state));
    assert.equal(paged.code, 0, paged.err);
    assert.deepEqual([paged.json().returned, paged.json().complete, paged.json().pages, state.reads.map((x) => x.page)], [5, true, 3, [1, 2, 3]]);
    const limited = await read(['--page-size', '2', '--limit', '3'], listing(all, { reads: [] }));
    assert.deepEqual([limited.json().returned, limited.json().complete], [3, false]);
    const capped = await read(['--page-size', '2', '--max-pages', '2'], listing(all, { reads: [] }));
    assert.deepEqual([capped.json().returned, capped.json().complete, capped.json().pages], [4, false, 2]);
    const again = await read(['--page-size', '2'], () => ({ status_code: 0, message: 'success', data: { personalCarousels: [atlas(1), atlas(2)], hasMore: true } }));
    assert.equal(again.code, 1);
    assert.match(again.err, /opens with the same first row as page 1/);
    const business = await read([], () => ({ status_code: 2001, message: '服务器开小差' }));
    assert.equal(business.code, 1);
    assert.match(business.err, /\[PLATFORM_ERROR\].*status_code 2001 — 服务器开小差/);
    assert.equal((await read([], () => ({ status_code: 40101, message: '请重新登录' }))).code, 77);
    assert.equal((await read([], () => raw({ sent: true, status: 429, text: '{}', headerNames: [] }))).code, 76);
    const lost = await read([], () => { throw lostConnection(); });
    assert.equal(lost.code, 1);
});

test('the read is not complete while the platform says there is more: a SHORT page with hasMore true is complete:false (the pager alone reads a short page as the last one); a short page the platform closes — hasMore false, or the total reached — is complete; a total that says more is not', async () => {
    // Default page size 20, two rows: a short page. Without hasMore the pager would end the read here and call it complete; hasMore: true is the platform saying it is not.
    const shortMore = (extra = {}) => () => ({ status_code: 0, message: 'success', data: { personalCarousels: [atlas(1), atlas(2)], hasMore: true, ...extra } });
    for (const extra of [{}, { total: '2' }, { total: '9' }]) {
        const r = await read([], shortMore(extra));
        assert.equal(r.code, 0, `${JSON.stringify(extra)}: ${r.err}`);
        assert.deepEqual([r.json().returned, r.json().pages, r.json().complete], [2, 1, false], `hasMore true ${JSON.stringify(extra)}: the platform said there is more`);
        assert.equal(r.json().reportedTotal, extra.total === undefined ? null : Number(extra.total), 'the platform\'s own count is still reported as it is');
    }
    // the same short page, closed by the platform: complete
    for (const data of [{ hasMore: false }, { hasMore: false, total: '2' }, { total: '2' }]) {
        const r = await read([], () => ({ status_code: 0, message: 'success', data: { personalCarousels: [atlas(1), atlas(2)], ...data } }));
        assert.equal(r.code, 0, `${JSON.stringify(data)}: ${r.err}`);
        assert.deepEqual([r.json().returned, r.json().complete], [2, true], JSON.stringify(data));
    }
    // a total-only answer whose total says there are more rows than the page had: the pager keeps reading (page 2 is empty), and what it read is fewer than the total — not complete
    const state = { reads: [] };
    const totalOnly = await read([], ({ url }) => {
        const page = Number(url.searchParams.get('page'));
        state.reads.push(page);
        return { status_code: 0, message: 'success', data: { personalCarousels: page === 1 ? [atlas(1), atlas(2)] : [], total: '5' } };
    });
    assert.equal(totalOnly.code, 0, totalOnly.err);
    assert.deepEqual([totalOnly.json().returned, totalOnly.json().reportedTotal, totalOnly.json().complete, state.reads], [2, 5, false, [1, 2]]);
});

test('an atlas id above 2^53 is refused on the READ path as well: material-atlases and material-detail print no rounded id as a fact (SCHEMA_MISMATCH, nothing on stdout, --raw included), and materialFacts refuses one for every library', async () => {
    // JSON.parse rounds a number above 2^53 (1000000000000000401 arrives as 1000000000000000400): what the platform sent and what was parsed cannot be told apart, so it must not be
    // printed as data — a caller would hand it to material-delete / material-rename, whose own guard stops it only after it was given out as a fact
    const answer = (row) => () => raw({ sent: true, status: 200, contentType: 'application/json', headerNames: [], text: `{"status_code":0,"message":"success","data":{"personalCarousels":[${row}],"total":"1","hasMore":false}}` });
    for (const argv of [[], ['--raw'], ['--page-size', '5']]) {
        const r = await read(argv, answer('{"materialId":1000000000000000401,"fileName":"x"}'));
        assert.equal(r.code, 1, argv.join(' '));
        assert.match(r.err, /\[SCHEMA_MISMATCH\].*"materialId" is a number too large to be read exactly/, argv.join(' '));
        assert.equal(r.out, '', `${argv.join(' ')}: nothing is printed`);
        assert.equal(r.factory.sent.length, 1, argv.join(' '));
    }
    // on a later row of the page, too: the rows before it are not printed either
    const second = await read([], answer('{"materialId":"1000000000000000401","fileName":"a"},{"materialId":1000000000000000402,"fileName":"b"}'));
    assert.equal(second.code, 1);
    assert.equal(second.out, '');
    // material-detail: the lookup, and the projection of the row it found, refuse it
    for (const argv of [['--type', 'atlas', '--id', '1000000000000000400'], ['--type', 'atlas', '--id', '1000000000000000401', '--raw']]) {
        const r = await go(argv, materialDetail, 'material-detail', answer('{"materialId":1000000000000000401,"fileName":"x"}'));
        assert.equal(r.code, 1, argv.join(' '));
        assert.match(r.err, /\[SCHEMA_MISMATCH\].*too large to be read exactly/, argv.join(' '));
        assert.equal(r.out, '', argv.join(' '));
    }
    // an id a number carries exactly, or one sent as text, is an id (printed as text)
    for (const id of ['401', '"1000000000000000401"', '9007199254740991']) {
        const r = await read([], answer(`{"materialId":${id},"fileName":"x"}`));
        assert.equal(r.code, 0, `${id}: ${r.err}`);
        assert.equal(r.json().rows[0].materialId, id.replace(/"/g, ''), id);
    }
    // the fact of a row: the same rule for the three libraries (an image's id is `materialid`)
    const rows = {
        video: { itemId: 'v1', title: 't', materialId: 1000000000000000401 }, image: { imageUris: ['u'], fileName: 'f', materialid: 1000000000000000401 }, atlas: { fileName: 'f', materialId: 1000000000000000401 },
    };
    for (const [type, row] of Object.entries(rows)) assert.throws(() => materialFacts(row, type, 'x'), /SCHEMA_MISMATCH.*too large to be read exactly/, type);
    assert.equal(materialFacts({ fileName: 'f', materialId: 9007199254740991 }, 'atlas', 'x').materialId, '9007199254740991', '2^53 - 1 is the largest id a number carries exactly');
    assert.throws(() => materialFacts({ fileName: 'f', materialId: 9007199254740992 }, 'atlas', 'x'), /too large to be read exactly/, '2^53 is where a rounded id starts');
});

test('usage errors come before a transport exists — no request, nothing made; --aavid is checked first', async () => {
    for (const argv of [['--page-size', '51'], ['--page-size', '0'], ['--limit', '0'], ['--max-pages', 'x'], ['--aavid', 'abc'], ['--page-size', 'abc'], ['--bogus']]) {
        const r = await read(argv, () => { throw new Error('nothing may be sent'); }, { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.deepEqual(r.factory.sent, [], argv.join(' '));
    }
    const help = await read(['--help'], () => ({}), { expectMade: 0 });
    assert.match(help.out, /^dy qianchuan material-atlases — .*\(read only\)/);
    for (const text of [/own request was never captured/, /unverified/, /HTTP form has not been sampled/, /--transport/]) assert.match(help.out.replace(/\s+/g, ' '), text);
    // the metrics of the request are NOT read from the atlas page's own code: they are the video / image libraries' — the help says so, and where the page takes its own
    const flat = help.out.replace(/\s+/g, ' ');
    assert.match(flat, /metrics of the request is COPIED from the video and image libraries/);
    assert.match(flat, /the 图文库 page takes its own from the metric selector of its module \(CAROUSEL_LIBRARY_LIST\), which no capture has shown/);
    assert.match(flat, /the platform answered this request on the real account on 2026-10-01/);
    assert.match(flat, /whether its metrics are these is not known/);
    // material-detail reads the same listing for --type atlas and says the same, shortly
    const detailHelp = await go(['--help'], materialDetail, 'material-detail', () => ({}), { expectMade: 0 });
    assert.match(detailHelp.out.replace(/\s+/g, ' '), /the 图文 listing's metrics is copied from the video and image libraries and is unverified/);
});

test('material-atlases over HTTP: the same GET through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: AAVID, gfversion: GFVERSION } });
    const extra = { commands: { qianchuan: { 'material-atlases': atlases } } };
    const fetch = fakeFetch(() => ({ status_code: 0, message: 'success', data: { personalCarousels: [atlas(1)], total: '1', hasMore: false } }));
    const ok = await runHttp(['qianchuan', 'material-atlases', '--transport', 'http', '--session-file', file], { fetch, extra });
    assert.equal(ok.code, 0, ok.err);
    assert.equal(fetch.calls.length, 1);
    const u = new URL(fetch.calls[0].url);
    assert.equal(u.origin + u.pathname, `https://qianchuan.jinritemai.com${LIST}`);
    assert.equal(fetch.calls[0].method, 'GET');
    assert.equal(u.searchParams.get('aavid'), AAVID);
    assert.equal(u.searchParams.get('orderBy'), '2');
    assert.equal(ok.json().returned, 1);
    const empty = fakeFetch(() => new Response('', { status: 200 }));
    const bad = await runHttp(['qianchuan', 'material-atlases', '--transport', 'http', '--session-file', file], { fetch: empty, extra });
    assert.equal(bad.code, 1);
    assert.match(bad.err, /\[SCHEMA_MISMATCH\].*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(empty.calls.length, 1, 'no retry');
});

// ---------------------------------------------------------------------------------------------------------------- material-detail

test('material-detail --type atlas: the row projected — the name is fileName, the api id field is materialId — found / not found in a listing read to its end / not in the pages read', async () => {
    const rows = Array.from({ length: 5 }, (_, i) => atlas(i + 1, i === 2 ? { tags: ['测试标签1'] } : {}));
    const detail = (argv) => go(['--type', 'atlas', ...argv], materialDetail, 'material-detail', listing(rows, { reads: [] }));
    const found = await detail(['--id', A(3), '--page-size', '2']);
    assert.equal(found.code, 0, found.err);
    const res = found.json();
    assert.deepEqual([res.found, res.complete, res.pagesRead, res.rowsRead], [true, false, 2, 4]);
    assert.deepEqual(res.material, {
        materialId: A(3), fileName: '测试图文3', imageCount: 1, hasTags: true, tags: ['测试标签1'], aigc: false, createTime: 1758000003, name: '测试图文3', nameField: 'fileName', apiIdField: 'materialId',
    });
    const absent = await detail(['--id', '1000000000000000999', '--page-size', '2']);
    assert.deepEqual([absent.json().found, absent.json().complete, absent.json().pagesRead, absent.json().material], [false, true, 3, null]);
    const bounded = await detail(['--id', '1000000000000000999', '--page-size', '2', '--max-pages', '1']);
    assert.deepEqual([bounded.json().found, bounded.json().complete], [false, false]);
    const raws = await detail(['--id', A(1), '--raw']);
    assert.equal(raws.json().material.legoMaterialId, atlas(1).legoMaterialId);
    // a row without a text fileName is a changed answer, --raw or not
    const bad = await go(['--type', 'atlas', '--id', A(1), '--raw'], materialDetail, 'material-detail', () => ({ status_code: 0, message: 'success', data: { personalCarousels: [{ materialId: A(1) }], total: '1', hasMore: false } }));
    assert.equal(bad.code, 1);
    assert.match(bad.err, /SCHEMA_MISMATCH.*fileName/);
    // the type is one of the table's own entries
    for (const type of ['constructor', '__proto__', 'toString', 'gif']) {
        const r = await go(['--type', type, '--id', A(1)], materialDetail, 'material-detail', () => ({}), { expectMade: 0 });
        assert.equal(r.code, 2, type);
        assert.match(r.err, /--type must be video, image or atlas/, type);
    }
});

// ---------------------------------------------------------------------------------------------------------------- material-state

test('material-state: the types are the three libraries; an atlas\'s name is fileName and the id its writes use is its materialId AS SENT; tags are read as a list of names or refused', () => {
    assert.deepEqual([...MATERIAL_TYPES], ['video', 'image', 'atlas']);
    assert.deepEqual(materialFacts(atlas(1), 'atlas', 'x'), { type: 'atlas', materialId: A(1), name: '测试图文1', nameField: 'fileName', apiId: A(1), apiIdField: 'materialId', hasTags: false, tags: undefined });
    assert.deepEqual(materialFacts({ materialId: 401, fileName: '' }, 'atlas', 'x').apiId, 401, 'a whole-number id goes back as the number it came as');
    assert.equal(materialFacts({ materialId: 401, fileName: '' }, 'atlas', 'x').materialId, '401');
    for (const row of [{ materialId: '1' }, { materialId: '1', fileName: 3 }, { materialId: '1', fileName: null }]) assert.throws(() => materialFacts(row, 'atlas', 'x'), /SCHEMA_MISMATCH/, JSON.stringify(row));
    for (const type of ['constructor', '__proto__', 'toString', '']) assert.throws(() => materialFacts(atlas(1), type, 'x'), /INTERNAL/, type);
    const tags = (t) => materialTagNames(materialFacts(atlas(1, t === undefined ? {} : { tags: t }), 'atlas', 'x'), 'x');
    assert.deepEqual(tags(undefined), []);
    assert.deepEqual(tags(null), []);
    assert.deepEqual(tags([]), []);
    assert.deepEqual(tags(['甲', '乙']), ['甲', '乙']);
    for (const bad of ['甲', 5, {}, [1], [''], [null], [{ tagName: '甲' }], ['甲', 2]]) assert.throws(() => tags(bad), /SCHEMA_MISMATCH/, JSON.stringify(bad));
    const copy = ['a'];
    assert.notEqual(materialTagNames({ hasTags: true, tags: copy }, 'x'), copy, 'a copy, not the row\'s own list');
});

test('material-state: findMaterials reads pages until EVERY wanted material has been found (or the listing ends), and says which: only a listing that ended proves a material absent', async () => {
    const rows = Array.from({ length: 7 }, (_, i) => atlas(i + 1));
    const get = async (ids, opts) => {
        const state = { reads: [] };
        const factory = pageFactory(listing(rows, state));
        const t = factory.make(SITES.qianchuan);
        const found = await findMaterials(t, { aavid: AAVID, gfversion: GFVERSION }, 'atlas', ids, opts);
        t.close();
        assert.equal(factory.closed, factory.made);
        return { found, reads: state.reads.map((x) => x.page) };
    };
    const both = await get([A(1), A(5)], { pageSize: 2, maxPages: 10 });
    assert.deepEqual([[...both.found.rows.keys()], both.found.missing, both.found.complete, both.found.pagesRead, both.reads], [[A(1), A(5)], [], false, 3, [1, 2, 3]], 'stops on the page that completed the set');
    const oneMissing = await get([A(2), '1000000000000000999'], { pageSize: 2, maxPages: 10 });
    assert.deepEqual([oneMissing.found.missing, oneMissing.found.complete, oneMissing.found.pagesRead], [['1000000000000000999'], true, 4], 'a listing read to its end: absent means absent');
    const bounded = await get([A(2), '1000000000000000999'], { pageSize: 2, maxPages: 2 });
    assert.deepEqual([bounded.found.missing, bounded.found.complete], [['1000000000000000999'], false], 'not in the pages read is not "not in the account"');
    // an answer with only a total (no hasMore): the total ends the read, and only when it is reached does a missing material count as absent
    const totalOnly = async (ids, opts) => {
        const factory = pageFactory(listing(rows, { reads: [] }, { shape: 'total' }));
        const t = factory.make(SITES.qianchuan);
        const found = await findMaterials(t, { aavid: AAVID, gfversion: GFVERSION }, 'atlas', ids, opts);
        t.close();
        return found;
    };
    const late = await totalOnly([A(6)], { pageSize: 2, maxPages: 10 });
    assert.deepEqual([[...late.rows.keys()], late.complete, late.pagesRead], [[A(6)], false, 3], 'found on page 3 of 4 by the total: the listing has more');
    const gone = await totalOnly(['1000000000000000999'], { pageSize: 2, maxPages: 10 });
    assert.deepEqual([gone.missing, gone.complete, gone.pagesRead, gone.rowsRead], [['1000000000000000999'], true, 4, 7], 'the total was reached: absent means absent');
    const cut = await totalOnly(['1000000000000000999'], { pageSize: 2, maxPages: 2 });
    assert.deepEqual([cut.complete, cut.pagesRead], [false, 2]);
    const first = await get([A(1)], { pageSize: 2, maxPages: 10 });
    assert.deepEqual([first.found.complete, first.found.pagesRead, first.reads], [false, 1, [1]], 'a material found on page 1 stops the read there: the listing is not proven to end');
    const one = await findMaterial(pageFactory(listing(rows, { reads: [] })).make(SITES.qianchuan), { aavid: AAVID, gfversion: GFVERSION }, 'atlas', A(7), { pageSize: 50, maxPages: 1 });
    assert.deepEqual([one.found, one.complete, one.row.fileName], [true, true, '测试图文7']);
    // duplicates: the same material twice on a page, or on two pages of a read that goes on (another wanted material is still missing), is a changed answer
    const dup = [atlas(1), atlas(2), atlas(1)];
    const factory = pageFactory(listing(dup, { reads: [] }));
    const t = factory.make(SITES.qianchuan);
    await assert.rejects(findMaterials(t, { aavid: AAVID }, 'atlas', [A(1)], { pageSize: 50, maxPages: 1 }), /SCHEMA_MISMATCH.*shows material 1000000000000000401 2 times/);
    await assert.rejects(findMaterials(t, { aavid: AAVID }, 'atlas', [A(1), '1000000000000000999'], { pageSize: 2, maxPages: 5 }), /SCHEMA_MISMATCH.*2 times/);
    t.close();
    // prefix / suffix / neighbours are not the material
    const near = [atlas(1, { materialId: '1000000000000000112' }), atlas(2, { materialId: '1000000000000000011' })];
    const f2 = pageFactory(listing(near, { reads: [] }));
    const t2 = f2.make(SITES.qianchuan);
    const exact = await findMaterials(t2, { aavid: AAVID }, 'atlas', ['1000000000000000011', '112', '10000000000000000112'], { pageSize: 50, maxPages: 1 });
    t2.close();
    assert.deepEqual([...exact.rows.keys()], ['1000000000000000011']);
    assert.deepEqual(exact.missing, ['112', '10000000000000000112']);
    // a row that is NOT wanted and comes twice (a listing that shifted while it was read): nothing is thrown — the wanted material is not the one that repeated — but the listing
    // has not been read to its end, so a material that is missing from it is not proven absent
    const shifted = [atlas(1), atlas(2), atlas(3), atlas(2)];
    const f3 = pageFactory(listing(shifted, { reads: [] }));
    const t3 = f3.make(SITES.qianchuan);
    const skipped = await findMaterials(t3, { aavid: AAVID }, 'atlas', ['1000000000000000999'], { pageSize: 2, maxPages: 5 });
    assert.deepEqual([skipped.missing, skipped.complete, skipped.repeated, skipped.rowsRead, skipped.pagesRead], [['1000000000000000999'], false, 1, 4, 2]);
    const seen = await findMaterial(t3, { aavid: AAVID }, 'atlas', A(3), { pageSize: 2, maxPages: 5 });
    assert.deepEqual([seen.found, seen.complete, seen.repeated], [true, false, 1], 'the material is found on page 2, whatever else repeated there: found is found, and the read says it was not clean');
    const again = await findMaterials(t3, { aavid: AAVID }, 'atlas', ['1000000000000000999'], { pageSize: 2, maxPages: 5 });
    assert.equal(again.repeated, 1, 'the same listing, the same answer');
    t3.close();
    const plain = pageFactory(listing(rows, { reads: [] }));
    const t4 = plain.make(SITES.qianchuan);
    const none = await findMaterials(t4, { aavid: AAVID }, 'atlas', ['1000000000000000999'], { pageSize: 2, maxPages: 10 });
    t4.close();
    assert.deepEqual([none.complete, none.repeated], [true, 0], 'a listing that does not repeat is complete as before');
});

// ---------------------------------------------------------------------------------------------------------------- material-rename, 图文

const rename = (argv, state, o) => goWith(assert, materialRename, 'material-rename', argv, state, o);

test('rename an atlas — a preview reads the 图文 listing and writes nothing: the current name (fileName), the requested one, the request — no skip_empty_tags, no tags key when the row had none', async () => {
    const r = await rename(['--type', 'atlas', '--id', A(1), '--to', '测试新图文'], freshState());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [`GET ${LIST}`]);
    assert.deepEqual(writesOf(r), []);
    const res = r.json();
    assert.deepEqual([item(r, A(1)).currentValue, item(r, A(1)).desiredValue, item(r, A(1)).outcome], ['测试图文1', '测试新图文', 'PREVIEW']);
    assert.deepEqual(res.material, { id: A(1), name: '测试图文1', nameField: 'fileName', hasTags: false });
    assert.deepEqual(res.request, {
        method: 'POST', path: PATHS.update.atlas, query: { aavid: '<digits>', gfversion: GFVERSION },
        body: { carousel_update_list: [{ material_id: A(1), file_name: '测试新图文' }], aavid: '<digits>' },
    });
    assert.equal(res.platformWrites, 0);
    assert.doesNotMatch(r.err, /no identity check was requested/);
});

test('THE REQUEST FIDELITY (图文 rename): carousel_update_list, material_id, file_name, and the row\'s tags exactly as it carried them — and NO skip_empty_tags, as the page sends none', async () => {
    const r = await rename(['--type', 'atlas', '--id', A(2), '--to', '测试新图文', '--execute'], freshState());
    assert.equal(r.code, 0, r.err);
    const [w, ...more] = writesOf(r);
    assert.equal(more.length, 0);
    assert.equal(w.method, 'POST');
    assert.equal(w.path, '/ad/api/tool/v1/material/update-atlas-info');
    assert.deepEqual(w.query, { aavid: AAVID, gfversion: GFVERSION });
    assertSigned(assert, w);
    // (0,y.M$)([{material_id:S.value.materialId,file_name:$.value,tags:S.value.tags}]) → { carousel_update_list: e }, then aavid
    assert.equal(w.body, JSON.stringify({ carousel_update_list: [{ material_id: A(2), file_name: '测试新图文' }], aavid: AAVID }));
    assert.deepEqual(Object.keys(JSON.parse(w.body).carousel_update_list[0]), ['material_id', 'file_name']);
    assert.equal(item(r, A(2)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.state.atlases[1].fileName, '测试新图文');
    assert.deepEqual(r.json().restore, [{ targetId: A(2), to: '测试图文2', from: '测试新图文' }]);
    for (const tags of [['测试标签1'], [], null]) {
        const t = await rename(['--type', 'atlas', '--id', A(1), '--to', '测试新图文', '--execute'], freshState({ atlases: [atlas(1, { tags })] }));
        assert.equal(t.code, 0, `${JSON.stringify(tags)}: ${t.err}`);
        const [entry] = JSON.parse(writesOf(t)[0].body).carousel_update_list;
        assert.deepEqual(Object.keys(entry), ['material_id', 'file_name', 'tags']);
        assert.deepEqual(entry.tags, tags);
        assert.match(item(t, A(1)).detail, /Checked unchanged: tags/);
    }
});

test('rename an atlas for real with the identity check first: identity, listing, conflict re-read, ONE write, read-back — VERIFIED_SUCCESS; the way back is the same command', async () => {
    const state = freshState();
    const r = await rename(['--type', 'atlas', '--id', A(1), '--to', '测试新图文', '--from', '测试图文1', '--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info', `GET ${LIST}`, `GET ${LIST}`, `POST ${PATHS.update.atlas}`, `GET ${LIST}`]);
    assert.deepEqual(r.factory.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'request', 'write', 'request']);
    assert.equal(r.json().overall, 'VERIFIED');
    assert.equal(r.json().transport.identity.verdict, 'MATCH');
    noSecrets(r);
    const back = await rename(['--type', 'atlas', '--id', A(1), '--to', '测试图文1', '--from', '测试新图文', '--execute'], state);
    assert.equal(back.code, 0, back.err);
    assert.equal(state.atlases[0].fileName, '测试图文1');
});

test('rename an atlas: refusal, a lost answer, an empty 200, accepted-but-not-applied, a lost answer that applied nothing, a lag shorter and a lag longer than the read-back\'s waits, a listing of several pages, a wall, a login, a request the page could not start, another login — each judged as in every write', async () => {
    const refuse = await rename(['--type', 'atlas', '--id', A(1), '--to', '新', '--execute'], freshState({ write: 'refuse' }));
    assert.equal(item(refuse, A(1)).outcome, 'FAILED');
    assert.match(item(refuse, A(1)).detail, /status_code 40001 — 操作失败 <digits>/);
    assert.equal(writesOf(refuse).length, 1);
    assert.deepEqual(refuse.waits, [], 'a refused rename applied nothing: the name the listing still shows is not a lag, and is not waited for');
    for (const write of ['lost', 'empty']) {
        const r = await rename(['--type', 'atlas', '--id', A(1), '--to', '新', '--execute'], freshState({ write }));
        assert.equal(item(r, A(1)).outcome, 'OBSERVED_DESIRED_STATE', write);
        assert.equal(r.code, 1, write);
        assert.deepEqual(r.waits, [], `${write}: applied and shown at once`);
    }
    const ignored = await rename(['--type', 'atlas', '--id', A(1), '--to', '新', '--execute'], freshState({ write: 'ignored' }));
    assert.equal(item(ignored, A(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(ignored.waits, [2500, 4000, 6000], 'accepted and never applied: every wait is used, the verdict stands');
    // the listing lags behind the write (the page itself waits 2 s before it refreshes its own): the read-back is read again after 2.5 s — reads only, ONE write
    const lag = await rename(['--type', 'atlas', '--id', A(1), '--to', '新', '--execute'], freshState({ write: 'lag' }));
    assert.equal(lag.code, 0, lag.err);
    assert.equal(item(lag, A(1)).outcome, 'VERIFIED_SUCCESS', 'the second read shows the name: judged as if the change had been visible at once');
    assert.deepEqual(lag.waits, [2500]);
    assert.equal(lag.json().readBack.reads, 2, 'the result says how many reads it took');
    assert.equal(writesOf(lag).length, 1, 'the rename was sent once');
    assert.deepEqual(lag.seen, [`GET ${LIST}`, `POST ${PATHS.update.atlas}`, `GET ${LIST}`, `GET ${LIST}`]);
    assert.deepEqual(lag.json().restore, [{ targetId: A(1), to: '测试图文1', from: '新' }]);
    // two atlases, one to a page: the walk stops at the page that holds the atlas, so the read-back window does not reach the end of the listing (complete: false) — and it is waited for all the same
    const paged = await rename(['--type', 'atlas', '--id', A(1), '--to', '新', '--page-size', '1', '--execute'], freshState({ write: 'lag' }));
    assert.equal(paged.code, 0, paged.err);
    assert.equal(item(paged, A(1)).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(paged.waits, [2500]);
    assert.deepEqual(paged.json().readBack, { complete: false, pagesRead: 1, rowsRead: 1, maxPages: 10, notReturned: 0, cut: false, reads: 2 });
    assert.deepEqual(paged.seen, [`GET ${LIST}`, `POST ${PATHS.update.atlas}`, `GET ${LIST}`, `GET ${LIST}`]);
    // the answer is lost and the rename was never applied: nothing acknowledged it, so a name that still reads as before after every wait is INDETERMINATE, not ACCEPTED_UNVERIFIED
    const lostNotApplied = await rename(['--type', 'atlas', '--id', A(1), '--to', '新', '--execute'], freshState({ custom: ({ path: p }) => { if (p === PATHS.update.atlas) throw lostConnection(); return undefined; } }));
    assert.equal(lostNotApplied.code, 1);
    assert.equal(item(lostNotApplied, A(1)).outcome, 'INDETERMINATE');
    assert.match(item(lostNotApplied, A(1)).detail, /a later read still shows the previous value; the write may not have applied/);
    assert.deepEqual(lostNotApplied.waits, [2500, 4000, 6000]);
    assert.equal(lostNotApplied.json().readBack.reads, 4);
    assert.equal(writesOf(lostNotApplied).length, 1, 'sent once');
    assert.equal(lostNotApplied.state.atlases[0].fileName, '测试图文1');
    // a lag longer than the waits cover ends as it always ended: four reads, every wait, never a second write
    const slow = await rename(['--type', 'atlas', '--id', A(1), '--to', '新', '--execute'], freshState({ write: 'slowlag' }));
    assert.equal(slow.code, 1);
    assert.equal(item(slow, A(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(slow.waits, [2500, 4000, 6000]);
    assert.equal(slow.json().readBack.reads, 4);
    assert.equal(writesOf(slow).length, 1, 'never a second write, however long the wait');
    assert.equal(slow.state.atlases[0].fileName, '测试图文1', 'the listing showed the previous name in every one of those reads');
    // a name at once, and another name than the previous and the requested one: no wait, nothing new in the result
    const fine = await rename(['--type', 'atlas', '--id', A(1), '--to', '新', '--execute'], freshState());
    assert.deepEqual(fine.waits, []);
    assert.equal(Object.hasOwn(fine.json().readBack, 'reads'), false);
    const renamedToo = await rename(['--type', 'atlas', '--id', A(1), '--to', '新', '--execute'], freshState({ write: 'sideeffect-name' }));
    assert.equal(item(renamedToo, A(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(renamedToo.waits, [], 'the platform also renamed it: a name that is neither the previous nor the requested one is not the state from before');
    assert.equal((await rename(['--type', 'atlas', '--id', A(1), '--to', '新', '--execute'], freshState({ write: 'wall' }))).code, 76);
    assert.equal((await rename(['--type', 'atlas', '--id', A(1), '--to', '新', '--execute'], freshState({ write: 'login' }))).code, 77);
    const notSent = await rename(['--type', 'atlas', '--id', A(1), '--to', '新', '--execute'], freshState({ custom: ({ path: p }) => (p === PATHS.update.atlas ? raw({ sent: false, error: 'refused by the page' }) : undefined) }));
    assert.equal(item(notSent, A(1)).notSent, true);
    assert.equal(notSent.json().platformWrites, 0);
    const other = freshState({ shop: OTHER_SHOP });
    const r79 = await rename(['--type', 'atlas', '--id', A(1), '--to', '新', '--execute', '--expect-shop-id', SHOP], other);
    assert.equal(r79.code, 79);
    assert.deepEqual(r79.seen, ['GET /ad/api/v1/account/user/info']);
    assert.deepEqual(other.writes, []);
});

test('rename an atlas: a name that is already there is NO_CHANGE_NEEDED; an unknown atlas is not written; the 50-character limit is the input\'s (for --to); usage errors come before a transport', async () => {
    const same = await rename(['--type', 'atlas', '--id', A(1), '--to', '测试图文1', '--execute'], freshState());
    assert.equal(item(same, A(1)).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(writesOf(same), []);
    const absent = await rename(['--type', 'atlas', '--id', '1000000000000000999', '--to', '新', '--execute'], freshState());
    assert.equal(item(absent, '1000000000000000999').outcome, 'FAILED');
    assert.deepEqual(writesOf(absent), []);
    const long = await rename(['--type', 'atlas', '--id', A(1), '--to', '测'.repeat(51)], freshState(), { expectMade: 0 });
    assert.equal(long.code, 2);
    for (const argv of [['--id', A(1), '--to', '新'], ['--type', 'atlas', '--to', '新'], ['--type', 'atlas', '--id', A(1)], ['--type', 'atlas', '--id', 'abc', '--to', '新'], ['--type', 'constructor', '--id', A(1), '--to', '新'], ['--type', 'atlas', '--id', A(1), '--to', '新', '--transport', 'http'], ['--type', 'atlas', '--id', A(1), '--to', '新', '--out', '/nonexistent-dir-for-test/x.json']]) {
      const r = await rename(argv, freshState(), { expectMade: 0 });
      assert.equal(r.code, 2, argv.join(' '));
      assert.deepEqual(r.factory.sent, [], argv.join(' '));
    }
});

test('the atlas rename and the listing it reads use the same account in every place they name one (the query of the listing and of the write, the body of the write)', async () => {
    const r = await rename(['--type', 'atlas', '--id', A(1), '--to', '新', '--execute', '--aavid', '9300000000000042'], freshState());
    assert.equal(r.code, 0, r.err);
    for (const s of r.factory.sent) assert.equal(s.query.aavid, '9300000000000042', `${s.method} ${s.path}`);
    assert.equal(JSON.parse(writesOf(r)[0].body).aavid, '9300000000000042');
    assert.deepEqual(new Set(seenOf(r.factory)), new Set([`GET ${LIST}`, `POST ${PATHS.update.atlas}`]));
    // materialPlatform is only used as the fake here: keep the import honest
    assert.equal(typeof materialPlatform, 'function');
});
