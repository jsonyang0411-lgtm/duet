// `product-drafts` (read) and `product-draft` (create / update / delete) — the 草稿箱 of the 发布商品 form — against a simulated platform: the list with the page's filters, the title-only
// form, the three writes and what they read back. Asserted: the page's bodies in its key order (byte for byte where it matters), the lists read before and after, what is printed (a draft's
// name only when it starts with xhs-test; never an image link), the outcomes that are not clean, and what the write guard refuses. Every value here is made up.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    CONTENT_UNVERIFIABLE, DRAFT_FORM_KEYS, DRAFT_PATHS, DRAFT_SKU_KEYS, TEST_PREFIX, TITLE_MAX_UNITS, checkCategoryId, checkDraftId, checkDraftRows, checkTitle, createBody, createdDraftId,
    deleteBody, draftFilters, draftFormData, draftRow, findDraft, formatBeijing, isTestName, judgeDraft, listBody, observedAfter, parseCategory, parseSort, publicRow, readDraftList,
    requestedAfter, saveBody, titleUnits, unixEnd, unixStart,
} from '../src/ark/product-drafts.mjs';
import { RISK, assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import * as readCmd from '../src/commands/product-drafts.mjs';
import * as writeCmd from '../src/commands/product-draft.mjs';
import fs from 'node:fs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, mismatch, ok, usage } from './support/http-harness.mjs';

const CAT = 'CAT-LEAF-1';
const PATH = (k) => DRAFT_PATHS[k].replace('edith:', '/api/edith');
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;
const T0 = 1_760_000_000_000;       // a made-up "now" (ms)

// ════════ the simulated platform ════════

const draft = (id, name, extra = {}) => ({ id, name, status: '0', createTime: T0, updateTime: T0, productUnionType: 0, image: { link: `https://img.example/${id}-SECRET-IMAGE.png` }, ...extra });

/**
 * The 草稿箱 as the platform answers it. cfg.keyword: 'contains' (default) | 'ignore' (the keyword is not applied) | 'exact'; cfg.hardDelete: a delete removes the row instead of
 * giving it status -1; cfg.lag: the list shows the box as it was before a write for that many reads; cfg.ignore: a create / save / delete answers ok and does nothing; cfg.omitId: a create's
 * answer has no productDraftId; cfg.afterBroken: after the first write the list answers rows without an id ('schema'), an error, or a login answer ('login'); cfg.freeze: the shop is frozen; cfg.failData / cfg.answer / cfg.listFail / cfg.freezeAnswer: forced answers.
 */
function platform(cfg = {}) {
    const st = { drafts: (cfg.drafts ?? []).map((d) => ({ ...d })), next: 700, clock: T0, writes: [], lists: [], stale: null };
    const snapshot = () => st.drafts.map((d) => ({ ...d }));
    const stage = () => { if (cfg.lag) st.stale = { reads: cfg.lag, rows: snapshot() }; };
    const listHandler = (r) => {
        st.lists.push(r.body);
        if (cfg.listFail) return { code: -1, success: false, msg: cfg.listFail };
        if (cfg.afterBroken && st.writes.length) {
            if (cfg.afterBroken === 'schema') return ok({ total: 1, productDrafts: [{ name: 'xhs-test no id' }] });
            if (cfg.afterBroken === 'login') return { code: -1, success: false, msg: '登录状态已过期' };
            return { code: -1, success: false, msg: '服务异常' };
        }
        const rows0 = st.stale && st.stale.reads > 0 ? st.stale.rows : st.drafts;
        if (st.stale && st.stale.reads > 0) st.stale.reads -= 1;
        const sp = r.body.searchParam ?? {};
        let rows = rows0.filter((d) => {
            if (sp.keyword && cfg.keyword !== 'ignore') {
                const hit = cfg.keyword === 'exact' ? d.name === sp.keyword : d.name.toLowerCase().includes(sp.keyword.toLowerCase());
                if (!hit) return false;
            }
            if (sp.createTimeFrom !== undefined && d.createTime < sp.createTimeFrom * 1000) return false;
            if (sp.createTimeTo !== undefined && d.createTime > sp.createTimeTo * 1000 + 999) return false;
            if (sp.updateTimeFrom !== undefined && d.updateTime < sp.updateTimeFrom * 1000) return false;
            if (sp.updateTimeTo !== undefined && d.updateTime > sp.updateTimeTo * 1000 + 999) return false;
            return true;
        });
        if (r.body.sortField) {
            const f = r.body.sortField === 'create_time' ? 'createTime' : 'updateTime';
            rows = [...rows].sort((a, b) => (r.body.order === 'asc' ? a[f] - b[f] : b[f] - a[f]));
        }
        const total = rows.length;
        const from = (r.body.pageNo - 1) * r.body.pageSize;
        const page = rows.slice(from, from + r.body.pageSize);
        if (total === 0) return ok({ draftIds: [], total: 0 });
        return ok({ draftIds: rows.map((d) => d.id), productDrafts: page, total });
    };
    const handler = (r) => {
        if (r.pathname === '/api/edith/product/check_freeze') return ok(cfg.freezeAnswer ?? { response: { success: true, code: 200 }, sellerFreeze: Boolean(cfg.freeze) });
        if (r.pathname === PATH('list')) return listHandler(r);
        if ([PATH('create'), PATH('save'), PATH('delete')].includes(r.pathname)) {
            st.writes.push({ pathname: r.pathname, method: r.method, body: r.body, rawBody: r.rawBody });
            if (cfg.answer) return cfg.answer;
            const failData = cfg.failData ? { failData: cfg.failData } : {};
            if (cfg.ignore) return ok({ ...failData });
            stage();
            st.clock += 60_000;
            if (r.pathname === PATH('create')) {
                st.next += 1;
                const id = cfg.numericIds ? st.next : `DRAFT-${st.next}`;
                st.drafts.push(draft(id, r.body.draft.name, { createTime: st.clock, updateTime: st.clock }));
                return ok({ ...(cfg.omitId ? {} : { productDraftId: id }), ...failData });
            }
            if (r.pathname === PATH('save')) {
                const d = st.drafts.find((x) => String(x.id) === String(r.body.draft.itemId));
                if (d) { d.name = r.body.draft.name; d.updateTime = st.clock; }
                return ok({ ...failData });
            }
            for (const id of r.body.productDraftIds) {
                if (cfg.hardDelete) st.drafts = st.drafts.filter((x) => String(x.id) !== String(id));
                else { const d = st.drafts.find((x) => String(x.id) === String(id)); if (d) d.status = '-1'; }
            }
            return ok({ ...failData });
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}

const run = async (cmd, opts, cfg) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await cmd.run({ ...opts }, h.ctx);
    return { out, r: out.result, h, st: p.st };
};
const verbs = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace('/api/edith/product/', '')}`);
const LIST = 'POST query_product_draft_list_v3';
const FREEZE = 'POST check_freeze';

// ════════ the pure parts ════════

test('titles: xhs-test prefix, one line, the page\'s length rule (a Chinese character counts 2); ids and categories are plain ids', () => {
    assert.equal(titleUnits('abc'), 3);
    assert.equal(titleUnits('草稿'), 4);
    assert.equal(titleUnits('é'), 1, 'Latin-1 counts once, as the page\'s regexp does');
    assert.equal(titleUnits('😀'), 4, 'an astral character is two UTF-16 units, each counted twice');
    assert.equal(checkTitle('xhs-test'), 'xhs-test');
    assert.equal(checkTitle('xhs-test 草稿'), 'xhs-test 草稿');
    assert.equal(checkTitle(`${TEST_PREFIX}${'a'.repeat(TITLE_MAX_UNITS - TEST_PREFIX.length)}`).length, TITLE_MAX_UNITS);
    assert.equal(titleUnits(`${TEST_PREFIX} ${'草'.repeat(25)}`), 59);
    assert.equal(checkTitle(`${TEST_PREFIX} ${'草'.repeat(25)}`).length, 34, '25 Chinese characters after the prefix and a space are 59 units');
    for (const bad of [undefined, null, '', 'draft', 'Xhs-test x', ' xhs-test', 'xhs_test', 'xhs-tes', 'xhs-test\nsecond', 'xhs-test\r', `${TEST_PREFIX}${'a'.repeat(TITLE_MAX_UNITS - TEST_PREFIX.length + 1)}`, 'xhs-test ' + '草'.repeat(26)]) {
        assert.throws(() => checkTitle(bad), usage, JSON.stringify(bad));
    }
    assert.equal(isTestName('xhs-test 1'), true);
    assert.deepEqual([isTestName('my draft'), isTestName(''), isTestName(null), isTestName(undefined), isTestName(5)], [false, false, false, false, false]);
    assert.equal(checkCategoryId(CAT), CAT);
    for (const bad of [undefined, '', 'a b', 'a/b', 7]) assert.throws(() => checkCategoryId(bad), usage, String(bad));
    assert.equal(checkDraftId('D-1'), 'D-1');
    assert.equal(checkDraftId(77), 77);
    for (const bad of [undefined, '', 'a b', 1.5, '../x']) assert.throws(() => checkDraftId(bad), usage, String(bad));
});

test('filters: sort, category depth, calendar days; the window is Beijing days as unix seconds (start of day, last second of the end day)', () => {
    assert.deepEqual(parseSort('create_time:desc'), { field: 'create_time', order: 'desc' });
    assert.deepEqual(parseSort('update_time:asc'), { field: 'update_time', order: 'asc' });
    for (const bad of ['create_time', 'create_time:ascend', 'createTime:asc', 'name:asc', 'create_time:ASC', '']) assert.throws(() => parseSort(bad), usage, bad);
    assert.deepEqual(parseCategory('3:abc_1'), { depth: 3, id: 'abc_1' });
    assert.deepEqual(parseCategory('1:top'), { depth: 1, id: 'top' });
    for (const bad of ['abc', '0:a', '6:a', '3:', '3:a b', 'x:a', '3-a']) assert.throws(() => parseCategory(bad), usage, bad);
    assert.equal(unixStart('2026-10-01'), Date.parse('2026-10-01T00:00:00+08:00') / 1000);
    assert.equal(unixEnd('2026-10-01'), Date.parse('2026-10-01T23:59:59+08:00') / 1000);
    const f = draftFilters({ keyword: 'kw', 'created-from': '2026-10-01', 'created-to': '2026-10-09', category: ['2:c1', '1:c0'], sort: 'update_time:desc' });
    assert.deepEqual(f, { keyword: 'kw', createdFrom: '2026-10-01', createdTo: '2026-10-09', updatedFrom: null, updatedTo: null, categories: [{ depth: 2, id: 'c1' }, { depth: 1, id: 'c0' }], sort: { field: 'update_time', order: 'desc' } });
    for (const bad of [{ keyword: '' }, { 'created-from': '2026-02-30' }, { 'updated-to': 'yesterday' }, { 'created-from': '2026-10-09', 'created-to': '2026-10-01' }, { 'updated-from': '2026-10-09', 'updated-to': '2026-10-01' }, { sort: 'x' }, { category: ['9:x'] }]) {
        assert.throws(() => draftFilters(bad), usage, JSON.stringify(bad));
    }
    assert.deepEqual(draftFilters({}), { keyword: null, createdFrom: null, createdTo: null, updatedFrom: null, updatedTo: null, categories: [], sort: null });
    // one day is a window: from and to may be the same day
    assert.equal(draftFilters({ 'updated-from': '2026-10-09', 'updated-to': '2026-10-09' }).updatedTo, '2026-10-09');
    assert.equal(draftFilters({ 'created-from': '2026-10-09', 'created-to': '2026-10-09' }).createdTo, '2026-10-09');
});

test('listBody: the page\'s body in its key order — searchParam only when it has a key, undefined ends dropped, lvl<depth> keys in the order chosen and topCategoryIds last', () => {
    assert.equal(JSON.stringify(listBody(draftFilters({}))), '{"pageNo":1,"pageSize":20}');
    assert.equal(JSON.stringify(listBody(draftFilters({}), { pageNo: 3, pageSize: 50 })), '{"pageNo":3,"pageSize":50}');
    assert.equal(JSON.stringify(listBody(draftFilters({ keyword: 'xhs-test' }))), '{"pageNo":1,"pageSize":20,"searchParam":{"keyword":"xhs-test"}}');
    const from = unixStart('2026-10-01');
    const to = unixEnd('2026-10-09');
    assert.equal(JSON.stringify(listBody(draftFilters({ 'created-from': '2026-10-01', 'created-to': '2026-10-09' }))), `{"pageNo":1,"pageSize":20,"searchParam":{"createTimeFrom":${from},"createTimeTo":${to}}}`);
    assert.equal(JSON.stringify(listBody(draftFilters({ 'updated-from': '2026-10-01' }))), `{"pageNo":1,"pageSize":20,"searchParam":{"updateTimeFrom":${from}}}`, 'one end only: the other is undefined and not sent');
    assert.equal(JSON.stringify(listBody(draftFilters({ 'updated-to': '2026-10-09' }))), `{"pageNo":1,"pageSize":20,"searchParam":{"updateTimeTo":${to}}}`);
    assert.equal(JSON.stringify(listBody(draftFilters({ category: ['3:c3', '1:c1', '3:c4'] }))), '{"pageNo":1,"pageSize":20,"searchParam":{"lvl3CategoryIds":["c3","c4"],"topCategoryIds":["c1"]}}');
    assert.equal(JSON.stringify(listBody(draftFilters({ category: ['2:c2'] }))), '{"pageNo":1,"pageSize":20,"searchParam":{"lvl2CategoryIds":["c2"]}}', 'no depth 1: topCategoryIds is undefined');
    assert.equal(JSON.stringify(listBody(draftFilters({ keyword: 'k', 'created-from': '2026-10-01', 'updated-to': '2026-10-09', category: ['1:c1'], sort: 'create_time:asc' }))),
        `{"pageNo":1,"pageSize":20,"searchParam":{"keyword":"k","createTimeFrom":${from},"updateTimeTo":${to},"topCategoryIds":["c1"]},"sortField":"create_time","order":"asc"}`);
    assert.equal(JSON.stringify(listBody(draftFilters({ sort: 'update_time:desc' }))), '{"pageNo":1,"pageSize":20,"sortField":"update_time","order":"desc"}');
    for (const size of [10, 20, 30, 40, 50]) assert.equal(listBody(draftFilters({}), { pageSize: size }).pageSize, size);
    for (const size of [0, 5, 15, 31, 41, 100, 20.5, '20']) assert.throws(() => listBody(draftFilters({}), { pageSize: size }), usage, String(size));
    for (const n of [0, -1, 1.5, '1']) assert.throws(() => listBody(draftFilters({}), { pageNo: n }), usage, String(n));
});

test('readDraftList: strict — the empty box (draftIds [] and total 0, no productDrafts) is an answer; a missing total, a missing list with rows reported, bad rows and repeated ids are not', () => {
    assert.deepEqual(readDraftList({ draftIds: [], total: 0 }), { total: 0, rows: [], draftIds: [], listOmitted: true, otherFields: [] });
    assert.deepEqual(readDraftList({ total: 0, productDrafts: [] }), { total: 0, rows: [], draftIds: null, listOmitted: false, otherFields: [] });
    const r = readDraftList({ total: 2, draftIds: ['A', 7], productDrafts: [{ id: 'A', name: 'x', status: '0', createTime: 5, updateTime: 6, productUnionType: 1, image: { link: 'u' } }, { id: 7 }], extra: 1, more: 2 });
    assert.deepEqual([r.total, r.rows.map((x) => x.id), r.draftIds, r.listOmitted, r.otherFields], [2, ['A', 7], ['A', 7], false, ['extra', 'more']]);
    assert.deepEqual([r.rows[1].name, r.rows[1].status, r.rows[1].deleted, r.rows[1].createTime, r.rows[1].hasImage], [null, null, null, null, false]);
    for (const bad of [null, [], 'x', {}, { productDrafts: [] }, { total: '0', draftIds: [] }, { total: -1, productDrafts: [] }, { total: 1.5, productDrafts: [] }, { total: NaN }, { total: null, productDrafts: [] },
        { total: 3 }, { total: 3, draftIds: [] }, { total: 1, productDrafts: null }, { total: 0, productDrafts: {} }, { total: 0, productDrafts: 'x' },
        { total: 1, productDrafts: [null] }, { total: 1, productDrafts: [{}] }, { total: 1, productDrafts: [{ id: '' }] }, { total: 1, productDrafts: [{ id: 'a b' }] }, { total: 1, productDrafts: [{ id: 1.5 }] },
        { total: 1, productDrafts: [{ id: 'A', name: 5 }] }, { total: 1, productDrafts: [{ id: 'A', status: {} }] }, { total: 1, productDrafts: [{ id: 'A', createTime: '1760000000000' }] },
        { total: 1, productDrafts: [{ id: 'A', updateTime: -5 }] }, { total: 1, productDrafts: [{ id: 'A', productUnionType: 'x' }] }, { total: 1, productDrafts: [{ id: 'A', image: 'u' }] },
        { total: 2, productDrafts: [{ id: 'A' }, { id: 'A' }] }, { total: 1, productDrafts: [{ id: 'A' }], draftIds: 'A' }, { total: 1, productDrafts: [{ id: 'A' }], draftIds: [{}] }]) {
        assert.throws(() => readDraftList(bad), mismatch, JSON.stringify(bad));
    }
    assert.deepEqual(readDraftList({ total: 1, productDrafts: [{ id: 'A', status: 0 }] }).rows[0].status, '0', 'a numeric status is kept as text');
    assert.equal(draftRow({ id: 'A', status: '-1' }).deleted, true);
    // the words name the row, counted from 1
    assert.throws(() => draftRow({}), (e) => mismatch(e) && /草稿 1 /.test(e.message));
    assert.throws(() => readDraftList({ total: 2, productDrafts: [{ id: 'A' }, { id: '' }] }), (e) => mismatch(e) && /草稿 2 /.test(e.message));
    // a time is absent (undefined, null) or a finite non-negative number: nothing else
    assert.deepEqual([draftRow({ id: 'A', createTime: null, updateTime: null }).createTime, draftRow({ id: 'A', createTime: null }).updateTime], [null, null]);
    for (const bad of [NaN, Infinity, -1, -0.5, '5', true, {}, []]) {
        assert.throws(() => draftRow({ id: 'A', createTime: bad }), mismatch, `createTime ${String(bad)}`);
        assert.throws(() => draftRow({ id: 'A', updateTime: bad }), mismatch, `updateTime ${String(bad)}`);
    }
    // zero is a value, not an absence: 0 ms (the epoch) and productUnionType 0 are kept
    const zero = draftRow({ id: 'A', createTime: 0, updateTime: 0, productUnionType: 0 });
    assert.deepEqual([zero.createTime, zero.updateTime, zero.productUnionType], [0, 0, 0]);
    assert.equal(publicRow(zero).kind, 'single');
    assert.equal(publicRow(zero).productUnionType, 0);
    assert.deepEqual([publicRow(draftRow({ id: 'A' })).named, publicRow(draftRow({ id: 'A', name: '' })).named, publicRow(draftRow({ id: 'A', name: 'x' })).named], [false, false, true]);
    assert.equal(draftRow({ id: 'A', status: '2' }).deleted, false);
});

test('publicRow: id, state, type and times; the name only for an xhs-test draft; never the image link; the raw row is kept apart', () => {
    const real = readDraftList({ total: 2, productDrafts: [{ id: 'A', name: 'SECRET-NAME', status: '0', createTime: T0, updateTime: T0 + 5000, productUnionType: 1, image: { link: 'https://img.example/SECRET.png' } },
        { id: 'B', name: 'xhs-test one', status: '-1', createTime: T0, updateTime: T0 }] }).rows;
    const a = publicRow(real[0]);
    const b = publicRow(real[1]);
    assert.deepEqual([a.id, a.isTestDraft, a.named, a.status, a.statusName, a.kind, a.hasImage, 'name' in a], ['A', false, true, '0', '待提交', 'union', true, false]);
    assert.deepEqual([b.id, b.name, b.isTestDraft, b.statusName, b.kind, b.hasImage], ['B', 'xhs-test one', true, '已删除', 'single', false]);
    assert.equal(a.createdAt, formatBeijing(T0));
    assert.match(a.createdAt, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    assert.equal(JSON.stringify([a, b]).includes('SECRET'), false);
    assert.equal(formatBeijing(Date.parse('2026-10-01T16:30:05+08:00')), '2026-10-01 16:30:05');
    assert.equal(formatBeijing(Date.parse('2026-10-01T00:00:00+08:00')), '2026-10-01 00:00:00', 'midnight is 00, not 24');
    assert.equal(formatBeijing(null), null);
    for (const bad of [NaN, Infinity, -Infinity, 'x', undefined, {}]) assert.equal(formatBeijing(bad), null, String(bad));
    assert.equal(formatBeijing(0), '1970-01-01 08:00:00', 'the epoch is a time, not an absence');
});

test('checkDraftRows: the keyword, the windows (inclusive of the last second), the sort and the category are reported per filter; a row outside a window or out of order is an error', () => {
    const rows = (...list) => list.map((d, i) => draftRow({ id: `D${i}`, ...d }));
    const day = (d, t = '12:00:00') => Date.parse(`${d}T${t}+08:00`);
    // keyword
    const kf = draftFilters({ keyword: 'Test' });
    let e = checkDraftRows(rows({ name: 'xhs-test a' }, { name: 'TEST b' }, { name: 'nothing' }, {}), kf)[0];
    assert.deepEqual([e.filter, e.verdict, e.rows_checked, e.rows_unverifiable], ['keyword', 'partial', 2, 2]);
    assert.deepEqual(e.unverifiable.map((u) => u.reason).sort(), ['field_missing', 'matched_on_unseen_field']);
    e = checkDraftRows(rows({ name: 'xhs-test a' }), kf)[0];
    assert.equal(e.verdict, 'verified');
    e = checkDraftRows([], kf)[0];
    assert.deepEqual([e.verdict, e.rows_checked, e.unverifiable[0].reason], ['unverified', 0, 'no_rows']);
    // windows
    const wf = draftFilters({ 'created-from': '2026-10-01', 'created-to': '2026-10-02', 'updated-from': '2026-10-03' });
    const inside = { createTime: day('2026-10-02', '23:59:59'), updateTime: day('2026-10-03', '00:00:00') };
    const [c, u] = checkDraftRows(rows(inside, { createTime: day('2026-10-01', '00:00:00'), updateTime: day('2026-12-31') }), wf);
    assert.deepEqual([c.filter, c.verdict, c.rows_checked, u.filter, u.verdict, u.rows_checked], ['created window', 'verified', 2, 'updated window', 'verified', 2]);
    assert.equal(checkDraftRows(rows({ createTime: day('2026-10-02', '23:59:59') + 999, updateTime: day('2026-10-03') }), wf)[0].verdict, 'verified', 'the last second of the end day, with its milliseconds, is inside');
    for (const bad of [{ createTime: day('2026-10-03', '00:00:00'), updateTime: day('2026-10-03') }, { createTime: day('2026-09-30', '23:59:59'), updateTime: day('2026-10-03') }, { createTime: day('2026-10-01'), updateTime: day('2026-10-02', '23:59:59') }]) {
        assert.throws(() => checkDraftRows(rows(bad), wf), mismatch, JSON.stringify(bad));
    }
    e = checkDraftRows(rows({ updateTime: day('2026-10-03') }, {}), draftFilters({ 'updated-from': '2026-10-03' }))[0];
    assert.deepEqual([e.verdict, e.rows_checked, e.unverifiable[0].reason], ['partial', 1, 'field_missing']);
    // category
    const cats = checkDraftRows(rows({ name: 'x' }), draftFilters({ category: ['3:c', '1:d'] }));
    assert.deepEqual([cats.length, cats[0].filter, cats[0].verdict, cats[0].asked, cats[0].unverifiable[0].reason], [1, 'category', 'unverified', ['3:c', '1:d'], 'no_row_check']);
    // sort
    const sf = draftFilters({ sort: 'create_time:desc' });
    e = checkDraftRows(rows({ createTime: 30 }, { createTime: 30 }, { createTime: 10 }), sf)[0];
    assert.deepEqual([e.filter, e.verdict, e.rows_checked], ['sort', 'verified', 3]);
    assert.throws(() => checkDraftRows(rows({ createTime: 10 }, { createTime: 30 }), sf), mismatch);
    assert.throws(() => checkDraftRows(rows({ updateTime: 30 }, { updateTime: 10 }), draftFilters({ sort: 'update_time:asc' })), mismatch);
    e = checkDraftRows(rows({ updateTime: 10 }, { updateTime: 10 }, { updateTime: 30 }), draftFilters({ sort: 'update_time:asc' }))[0];
    assert.deepEqual([e.verdict, e.rows_checked], ['verified', 3]);   // ties are in order either way
    e = checkDraftRows(rows({ createTime: 30 }), sf)[0];
    assert.deepEqual([e.verdict, e.rows_checked, e.unverifiable[0].reason, e.unverifiable[0].rows], ['unverified', 0, 'too_few_rows', 1]);
    e = checkDraftRows(rows({ createTime: 30 }, {}, { createTime: 10 }), sf)[0];
    assert.deepEqual([e.verdict, e.rows_checked, e.unverifiable.map((x) => x.reason)], ['partial', 2, ['field_missing']]);
    assert.deepEqual(checkDraftRows(rows({ name: 'x' }), draftFilters({})), [], 'no filter, nothing to report');
});

test('draftFormData: the title-only form of a single good, byte for byte; a save names the draft first; every key is one the guard knows; each call is a new object', () => {
    const body = createBody({ categoryId: CAT, title: 'xhs-test 草稿' });
    assert.equal(JSON.stringify(body), `{"draft":{"categoryId":"${CAT}","isGeneralSettings":{"deliveryTime":true,"whcode":true,"imageBindSpu":true,"imagesDesc":true,"imagesDescV2":false,"logisticsPlanId":true},`
        + '"name":"xhs-test 草稿","nutritionFacts":null,"attributes":[],"stockType":1,"qualifications":[],"usePlayback":1,"deliveryMode":0,"variantIds":[],"mainSpecEnable":2,'
        + '"skuData":[{"ipq":1,"price":{"includeTax":false,"priceInfo":{}},"deliveryTime":{"type":4},"variants":[],"available":true,"images":[],"imageDescriptions":[],"stockChange":0,"stock":0}],'
        + '"source":2,"enableMultiWarehouse":false,"images":[],"imageDescriptions":[]}}');
    const save = saveBody({ categoryId: CAT, title: 'xhs-test two', draftId: 'D-9' });
    assert.deepEqual(Object.keys(save.draft).slice(0, 2), ['itemId', 'categoryId']);
    assert.equal(save.draft.itemId, 'D-9');
    assert.equal(saveBody({ categoryId: CAT, title: 'xhs-test two', draftId: 42 }).draft.itemId, 42, 'a numeric id stays a number');
    assert.deepEqual(Object.keys(save.draft).filter((k) => k !== 'itemId'), Object.keys(body.draft));
    for (const k of Object.keys(save.draft)) assert.ok(DRAFT_FORM_KEYS.includes(k), k);
    for (const k of Object.keys(save.draft.skuData[0])) assert.ok(DRAFT_SKU_KEYS.includes(k), k);
    // no content of any kind: no price, stock, image, brand, shipping template or logistics plan, and nothing that ties it to another object
    for (const k of ['productUnionType', 'sourceId', 'spuId', 'opportunityId', 'isChannel', 'brandId', 'shippingTemplateId', 'logisticsPlanId', 'expectedPurchasableTime', 'standardSizeTableInfo']) {
        assert.equal(k in save.draft, false, k);
    }
    assert.equal('price' in save.draft.skuData[0].price, false);
    assert.equal(draftFormData({ categoryId: CAT, title: 'xhs-test x' }) === draftFormData({ categoryId: CAT, title: 'xhs-test x' }), false);
    const a = draftFormData({ categoryId: CAT, title: 'xhs-test x' });
    a.skuData[0].stock = 99;
    assert.equal(draftFormData({ categoryId: CAT, title: 'xhs-test x' }).skuData[0].stock, 0, 'no shared state between calls');
    assert.throws(() => draftFormData({ categoryId: CAT, title: 'plain' }), usage);
    assert.throws(() => draftFormData({ categoryId: '', title: 'xhs-test x' }), usage);
    assert.throws(() => saveBody({ categoryId: CAT, title: 'xhs-test x', draftId: '' }), usage);
    assert.equal(JSON.stringify(deleteBody({ draftId: 'D-9' })), '{"productDraftIds":["D-9"],"channel":2}');
    assert.equal(JSON.stringify(deleteBody({ draftId: 5 })), '{"productDraftIds":[5],"channel":2}');
    assert.throws(() => deleteBody({ draftId: '' }), usage);
    assert.equal(createdDraftId({ productDraftId: 'D-1' }), 'D-1');
    assert.equal(createdDraftId({ productDraftId: 12 }), 12);
    for (const bad of [undefined, null, {}, { productDraftId: '' }, { productDraftId: 'a b' }, { productDraftId: {} }]) assert.equal(createdDraftId(bad), null, JSON.stringify(bad));
});

test('judgeDraft / requestedAfter / observedAfter: create is at desired for a live draft of that name; update and delete are held to xhs-test names; absence needs a complete read', () => {
    const rows = readDraftList({ total: 5, productDrafts: [
        { id: 'T1', name: 'xhs-test one', status: '0', updateTime: 100 }, { id: 'R1', name: 'SECRET-REAL', status: '0' }, { id: 'T2', name: 'xhs-test gone', status: '-1' },
        { id: 'U1', name: 'xhs-test union', status: '0', productUnionType: 1 }, { id: 'N1', status: '0' },
    ] }).rows;
    assert.equal(judgeDraft('create', { rows, title: 'xhs-test one' }).atDesired, true);
    assert.deepEqual(judgeDraft('create', { rows, title: 'xhs-test new' }), {});
    assert.deepEqual(judgeDraft('create', { rows, title: 'xhs-test gone' }), {}, 'a deleted draft of that name does not count');
    assert.equal(judgeDraft('update', { rows, id: 'T1', title: 'xhs-test two' }).row.id, 'T1');
    assert.equal(judgeDraft('update', { rows, id: 'T1', title: 'xhs-test one' }).atDesired, true);
    assert.match(judgeDraft('update', { rows, id: 'R1', title: 'xhs-test two' }).conflict, /not an xhs-test draft/);
    assert.match(judgeDraft('update', { rows, id: 'N1', title: 'xhs-test two' }).conflict, /not an xhs-test draft/, 'a draft with no name is not an xhs-test draft');
    assert.match(judgeDraft('update', { rows, id: 'T2', title: 'xhs-test two' }).conflict, /is deleted/);
    assert.match(judgeDraft('update', { rows, id: 'U1', title: 'xhs-test two' }).conflict, /组合品/);
    assert.match(judgeDraft('update', { rows, id: 'NOPE', title: 'xhs-test two' }).conflict, /no draft with the id NOPE/);
    assert.match(judgeDraft('update', { rows, id: 'NOPE', title: 'xhs-test two', complete: true }).conflict, /no draft with the id NOPE/, 'an update of an absent draft is a conflict even when the read was complete');
    assert.equal(judgeDraft('delete', { rows, id: 'T1' }).row.id, 'T1');
    assert.deepEqual(judgeDraft('delete', { rows, id: 'T2' }), { atDesired: true, row: rows[2], alreadyDeleted: true });
    assert.match(judgeDraft('delete', { rows, id: 'R1' }).conflict, /not an xhs-test draft/);
    assert.deepEqual(judgeDraft('delete', { rows, id: 'GONE', complete: true }), { atDesired: true, absent: true });
    assert.deepEqual(judgeDraft('delete', { rows, id: 'GONE' }), { atDesired: true, absent: true }, 'a read is taken for complete unless it says otherwise');
    assert.match(judgeDraft('delete', { rows, id: 'GONE', complete: false }).conflict, /not complete/);
    assert.match(judgeDraft('delete', { rows, id: 't1', complete: false }).conflict, /no draft with the id t1/, 'ids are compared exactly');
    assert.equal(findDraft(rows, 't1'), null);
    assert.throws(() => judgeDraft('move', { rows, id: 'T1' }), usage);
    const noStatus = readDraftList({ total: 1, productDrafts: [{ id: 'S1', name: 'xhs-test s' }] }).rows;
    assert.match(judgeDraft('delete', { rows: noStatus, id: 'S1' }).conflict, /no status/);
    // requested / observed
    assert.deepEqual(requestedAfter('create', { title: 'xhs-test n' }), { present: true, name: 'xhs-test n', singleGood: true, deleted: false });
    assert.deepEqual(requestedAfter('update', { title: 'xhs-test n' }), { present: true, name: 'xhs-test n', deleted: false, savedAfter: true });
    assert.deepEqual(requestedAfter('delete', { title: 'x' }), { deleted: true });
    const made = readDraftList({ total: 2, productDrafts: [{ id: 'X1', name: 'xhs-test n', status: '0', productUnionType: 0, createTime: T0 }, { id: 'X0', name: 'xhs-test n', status: '0' }] }).rows;
    assert.deepEqual(observedAfter('create', { rows: made, id: 'X1', title: 'xhs-test n' }).observed, { present: true, name: 'xhs-test n', singleGood: true, deleted: false });
    assert.equal(observedAfter('create', { rows: made, id: 'X1', title: 'xhs-test n' }).id, 'X1');
    assert.deepEqual(observedAfter('create', { rows: made, id: 'MISSING', title: 'xhs-test n' }).observed, { present: false, name: undefined, singleGood: undefined, deleted: undefined });
    assert.equal(observedAfter('create', { rows: made, id: null, beforeIds: new Set(['X0']), title: 'xhs-test n' }).id, 'X1', 'no id in the answer: the one new row with the name');
    assert.equal(observedAfter('create', { rows: made, beforeIds: new Set(['X0']), title: 'xhs-test n' }).id, 'X1', 'an id that is not given at all is no id');
    // an id the answer gave that is not listed (yet) is looked for by that id only: another new draft of the same name is not it
    const only = readDraftList({ total: 1, productDrafts: [{ id: 'Z9', name: 'xhs-test n', status: '0' }] }).rows;
    const missing = observedAfter('create', { rows: only, id: 'GIVEN-1', beforeIds: new Set(), title: 'xhs-test n' });
    assert.deepEqual([missing.id, missing.observed.present], [null, false]);
    assert.equal(observedAfter('create', { rows: made, id: null, beforeIds: new Set(), title: 'xhs-test n' }).id, null, 'two new rows of that name: not told apart');
    assert.equal(observedAfter('create', { rows: made, id: null, beforeIds: new Set(['X0', 'X1']), title: 'xhs-test n' }).id, null);
    const union = readDraftList({ total: 1, productDrafts: [{ id: 'X2', name: 'xhs-test n', status: '0', productUnionType: 1 }] }).rows;
    assert.equal(observedAfter('create', { rows: union, id: 'X2', title: 'xhs-test n' }).observed.singleGood, false);
    const updated = readDraftList({ total: 1, productDrafts: [{ id: 'T1', name: 'xhs-test two', status: '0', updateTime: 200 }] }).rows;
    assert.deepEqual(observedAfter('update', { rows: updated, id: 'T1', title: 'x', before: { updateTime: 100 } }).observed, { present: true, name: 'xhs-test two', deleted: false, savedAfter: true });
    assert.equal(observedAfter('update', { rows: updated, id: 'T1', title: 'x', before: { updateTime: 200 } }).observed.savedAfter, false);
    assert.equal(observedAfter('update', { rows: updated, id: 'T1', title: 'x', before: { updateTime: null } }).observed.savedAfter, undefined);
    assert.equal(observedAfter('update', { rows: [], id: 'T1', title: 'x', before: { updateTime: 1 } }).observed.present, false);
    assert.deepEqual(observedAfter('delete', { rows: [], id: 'T1' }).observed, { deleted: true });
    assert.match(observedAfter('delete', { rows: [], id: 'T1' }).info.how, /no longer in the draft box/);
    const soft = readDraftList({ total: 1, productDrafts: [{ id: 'T1', name: 'xhs-test x', status: '-1' }] }).rows;
    assert.deepEqual(observedAfter('delete', { rows: soft, id: 'T1' }).observed, { deleted: true });
    assert.match(observedAfter('delete', { rows: soft, id: 'T1' }).info.how, /status -1/);
    assert.equal(observedAfter('delete', { rows: updated, id: 'T1' }).observed.deleted, false);
    assert.equal(findDraft(rows, 'T1').id, 'T1');
    assert.equal(findDraft(rows, 'nope'), null);
    assert.deepEqual(CONTENT_UNVERIFIABLE.map((x) => x.field), ['draft.categoryId', 'draft form content']);
});

// ════════ the registry ════════

test('the registry holds the three writes to the page\'s request: the title-only form with an xhs-test name, the draft\'s id for a save, one id and channel 2 for a delete; the list is a registered read', () => {
    const post = (path, body) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${path}`, body: JSON.stringify(body) });
    const good = createBody({ categoryId: CAT, title: 'xhs-test one' });
    assert.equal(assertWriteRequest(post(PATH('create'), good), 'product.draft.create').id, 'product.draft.create');
    assert.equal(assertWriteRequest(post(PATH('save'), saveBody({ categoryId: CAT, title: 'xhs-test one', draftId: 'D-1' })), 'product.draft.save').id, 'product.draft.save');
    assert.equal(assertWriteRequest(post(PATH('save'), saveBody({ categoryId: CAT, title: 'xhs-test one', draftId: 17 })), 'product.draft.save').id, 'product.draft.save');
    assert.equal(assertWriteRequest(post(PATH('delete'), deleteBody({ draftId: 'D-1' })), 'product.draft.delete').id, 'product.draft.delete');
    assert.equal(assertWriteRequest(post(PATH('delete'), { productDraftIds: [9], channel: 2 }), 'product.draft.delete').id, 'product.draft.delete');
    const withDraft = (change) => ({ draft: { ...good.draft, ...change } });
    const without = (key) => { const d = { ...good.draft }; delete d[key]; return { draft: d }; };
    const create = (b) => () => assertWriteRequest(post(PATH('create'), b), 'product.draft.create');
    const save = (b) => () => assertWriteRequest(post(PATH('save'), b), 'product.draft.save');
    for (const bad of [
        withDraft({ name: 'my real draft' }), withDraft({ name: 'xhs-tes' }), withDraft({ name: '' }), withDraft({ name: 'xhs-test\nx' }), withDraft({ name: `xhs-test${'a'.repeat(60)}` }), withDraft({ name: 5 }),
        withDraft({ categoryId: '' }), withDraft({ categoryId: 'a b' }), withDraft({ categoryId: 5 }), without('categoryId'), without('name'),
        withDraft({ itemId: 'D-1' }),
        withDraft({ productUnionType: 1 }), withDraft({ sourceId: 'S' }), withDraft({ spuId: 'S' }), withDraft({ opportunityId: 'O' }), withDraft({ isChannel: true }), withDraft({ brandId: '1' }),
        withDraft({ shippingTemplateId: 'T' }), withDraft({ logisticsPlanId: 'L' }), withDraft({ description: 'text' }), withDraft({ itemShortTitle: 'x' }), withDraft({ standardSizeTableInfo: '{}' }),
        withDraft({ images: [{ path: 'p', link: 'l' }] }), withDraft({ attributes: [{ attributeId: 'a' }] }), withDraft({ stockType: 3 }), withDraft({ source: 13 }), withDraft({ nutritionFacts: {} }),
        withDraft({ isGeneralSettings: { deliveryTime: true } }), withDraft({ skuData: [] }), without('skuData'),
        withDraft({ skuData: [{ ...good.draft.skuData[0], stock: 10 }] }), withDraft({ skuData: [{ ...good.draft.skuData[0], price: { price: 1900, includeTax: false, priceInfo: {} } }] }),
        withDraft({ skuData: [{ ...good.draft.skuData[0], skuId: 'S1' }] }), withDraft({ skuData: [good.draft.skuData[0], good.draft.skuData[0]] }), withDraft({ skuData: [{ ...good.draft.skuData[0], variants: [{ attributeId: 'a' }] }] }),
        { draft: 'x' }, { draft: [] }, { draft: null }, {}, { ...good, extra: 1 }, { drafts: good.draft },
    ]) assert.throws(create(bad), refused, JSON.stringify(bad).slice(0, 160));
    // the words: each refusal names what is wrong
    for (const [bad, re] of [[{ draft: [] }, /draft must be the form data/], [{ draft: 'x' }, /draft must be the form data/], [withDraft({ name: 'plain' }), /name must start with "xhs-test"/], [withDraft({ name: 'xhs-test\nx' }), /one line/],
        [withDraft({ productUnionType: 1 }), /carries productUnionType/], [withDraft({ itemId: 'D-1' }), /itemId must be absent/], [withDraft({ categoryId: 'a b' }), /categoryId must be the leaf category id/], [without('skuData'), /skuData must be/],
        [withDraft({ attributes: ['x'] }), /attributes must be \[\]/]]) {
        assert.throws(create(bad), (e) => refused(e) && re.test(e.message), JSON.stringify(bad).slice(0, 100));
    }
    // the length rule is the page's 60 units (a Chinese character counts 2): 60 passes, 61 does not
    for (const name of [`xhs-test${'a'.repeat(52)}`, `xhs-test${'草'.repeat(26)}`, `xhs-test ${'草'.repeat(25)}`]) assert.equal(assertWriteRequest(post(PATH('create'), withDraft({ name })), 'product.draft.create').id, 'product.draft.create', name);
    for (const name of [`xhs-test${'a'.repeat(53)}`, `xhs-test${'草'.repeat(26)}a`, `xhs-test ${'草'.repeat(26)}`]) assert.throws(create(withDraft({ name })), (e) => refused(e) && /units long/.test(e.message), name);
    const saved = saveBody({ categoryId: CAT, title: 'xhs-test one', draftId: 'D-1' });
    assert.throws(save({ draft: { ...saved.draft, itemId: undefined } }), (e) => refused(e) && /itemId must be the draft's id/.test(e.message));
    for (const bad of [{ draft: { ...saved.draft, itemId: undefined } }, { draft: { ...saved.draft, itemId: '' } }, { draft: { ...saved.draft, itemId: 'a b' } }, { draft: { ...saved.draft, itemId: 1.5 } },
        { draft: { ...saved.draft, itemId: {} } }, { draft: { ...saved.draft, name: 'plain' } }, good]) {
        assert.throws(save(bad), refused, JSON.stringify(bad).slice(0, 160));
    }
    for (const bad of [{ productDraftIds: [], channel: 2 }, { productDraftIds: ['a', 'b'], channel: 2 }, { productDraftIds: 'a', channel: 2 }, { productDraftIds: [''], channel: 2 }, { productDraftIds: ['a b'], channel: 2 },
        { productDraftIds: [{}], channel: 2 }, { productDraftIds: ['a'], channel: 1 }, { productDraftIds: ['a'], channel: '2' }, { productDraftIds: ['a'] }, { productDraftIds: ['a'], channel: 2, force: true }, { channel: 2 }]) {
        assert.throws(() => assertWriteRequest(post(PATH('delete'), bad), 'product.draft.delete'), refused, JSON.stringify(bad));
    }
    assert.throws(() => assertWriteRequest({ method: 'DELETE', url: `https://ark.xiaohongshu.com${PATH('delete')}?productDraftIds=a` }, 'product.draft.delete'), refused, 'it is a POST');
    assert.throws(() => assertWriteRequest(post(PATH('create'), good), 'product.draft.save'), refused, 'another write\'s path under this id');
    assert.throws(() => assertWriteRequest(post(PATH('list'), { pageNo: 1, pageSize: 20 }), 'product.draft.create'), refused);
    for (const k of ['create', 'save', 'delete']) assert.equal(isReadRequest('POST', PATH(k)), false, k);
    assert.equal(isReadRequest('POST', PATH('list')), true);
    for (const id of ['product.draft.create', 'product.draft.save', 'product.draft.delete']) {
        const e = writeEntry(id);
        assert.deepEqual([e.risk, e.read, e.live], [RISK.INTERNAL, 'product-drafts', { date: '2026-10-13', section: '三十四' }], id);
        assert.equal(e.method, 'POST');
    }
    assert.deepEqual([writeEntry('product.draft.create').undo, writeEntry('product.draft.save').undo, writeEntry('product.draft.delete').undo], ['product.draft.delete', 'self', 'product.draft.create']);
});

// ════════ product-drafts (read) ════════

test('product-drafts: ONE POST with the page\'s body; id, state, type and times — the name only of an xhs-test draft, never the image link; --raw is sensitive', async () => {
    const cfg = { drafts: [draft('D-1', 'SECRET-REAL-NAME', { createTime: T0 + 2000, updateTime: T0 + 3000 }), draft('D-2', 'xhs-test one', { createTime: T0, updateTime: T0 + 1000, productUnionType: 1 }), draft('D-3', 'xhs-test gone', { status: '-1' })] };
    const { r, h, out } = await run(readCmd, {}, cfg);
    assert.deepEqual(verbs(h), [LIST]);
    assert.equal(h.seen[0].rawBody, '{"pageNo":1,"pageSize":20}');
    assert.deepEqual([r.total, r.read, r.pages, r.complete, r.stop, r.problems], [3, 3, 1, true, 'total-reached', []]);
    assert.deepEqual(r.drafts.map((d) => d.id), ['D-1', 'D-2', 'D-3']);
    assert.deepEqual(r.drafts.map((d) => [d.isTestDraft, d.statusName, d.kind]), [[false, '待提交', 'single'], [true, '待提交', 'union'], [true, '已删除', 'single']]);
    assert.deepEqual(r.drafts.map((d) => d.name), [undefined, 'xhs-test one', 'xhs-test gone']);
    assert.equal(r.testDrafts, 2);
    assert.deepEqual(r.answer.draftIds, { count: 3, sameAsRows: true, note: r.answer.draftIds.note });
    assert.deepEqual([r.answer.listOmitted, r.answer.otherFields], [false, []]);
    assert.equal(JSON.stringify(r).includes('SECRET'), false, 'neither the seller\'s name nor an image link is printed');
    assert.deepEqual([r.filters.keyword, r.filters.pageSize, r.filters.sort, r.filtersChecked], [null, 20, null, []]);
    assert.match(r.units.createTime, /ms since the epoch/);
    assert.equal(out.sensitive, false);
    const raw = await run(readCmd, { raw: true }, cfg);
    assert.equal(raw.out.sensitive, true);
    assert.equal(raw.r.drafts[0].name, 'SECRET-REAL-NAME');
    assert.equal(raw.r.drafts[0].image.link.includes('SECRET-IMAGE'), true);
    assert.equal('_raw' in raw.r.drafts[0], false);
    assert.ok(raw.h.notes.some((n) => /\[RAW\]/.test(n)));
});

test('product-drafts: draftIds that list more (or other) ids than the rows are reported as different, not as the same; ids of several pages are gathered', async () => {
    const rows = [draft('D-1', 'xhs-test a'), draft('D-2', 'xhs-test b')];
    const more = harness(() => ok({ draftIds: ['D-1', 'D-2', 'D-3'], productDrafts: rows, total: 2 }));
    const a = (await readCmd.run({}, more.ctx)).result;
    assert.deepEqual([a.read, a.answer.draftIds.count, a.answer.draftIds.sameAsRows], [2, 3, false]);
    const other = harness(() => ok({ draftIds: ['D-1', 'D-9'], productDrafts: rows, total: 2 }));
    assert.equal((await readCmd.run({}, other.ctx)).result.answer.draftIds.sameAsRows, false, 'the same count is not the same ids');
    const none = harness(() => ok({ productDrafts: rows, total: 2, note: 'x' }));
    const c = (await readCmd.run({}, none.ctx)).result;
    assert.deepEqual([c.answer.draftIds, c.answer.otherFields], [null, ['note']]);
    // two pages: the ids are gathered across them
    const many = Array.from({ length: 12 }, (_, i) => draft(`D-${200 + i}`, `xhs-test n${i}`));
    const paged = await run(readCmd, { all: true, 'page-size': '10' }, { drafts: many });
    assert.deepEqual([paged.r.pages, paged.r.answer.draftIds.count], [2, 24], 'each answer lists every match, so the gathered list repeats them');
});

test('product-drafts: the answer recorded live for an account without drafts (fixture) is read as an empty box, and the request is the recorded one', async () => {
    const fx = JSON.parse(fs.readFileSync(new URL('./fixtures/product-drafts-empty-box.json', import.meta.url), 'utf8'));
    const h = harness(() => fx.response);
    const out = await readCmd.run({}, h.ctx);
    assert.deepEqual(h.seen[0].body, fx.request);
    assert.deepEqual([out.result.total, out.result.read, out.result.complete, out.result.answer.listOmitted, out.result.answer.otherFields], [0, 0, true, true, []]);
});

test('product-drafts: an empty box (the platform answers draftIds [] and total 0) is a result, with the note that no row has been seen', async () => {
    const { r, h } = await run(readCmd, {}, {});
    assert.deepEqual(verbs(h), [LIST]);
    assert.deepEqual([r.total, r.read, r.complete, r.drafts, r.testDrafts], [0, 0, true, [], 0]);
    assert.deepEqual([r.answer.listOmitted, r.answer.draftIds.count, r.answer.draftIds.sameAsRows], [true, 0, null], 'two empty lists are not "the same as the rows": there is nothing to compare');
    assert.match(r.notes[0], /has not been seen on this account/);
});

test('product-drafts: the filters go out as the page sends them and are reported per filter; sorted rows are checked', async () => {
    const cfg = { drafts: [draft('D-1', 'xhs-test a', { createTime: T0 + 3000, updateTime: T0 + 9000 }), draft('D-2', 'xhs-test b', { createTime: T0 + 1000, updateTime: T0 + 8000 }), draft('D-3', 'other', { createTime: T0 + 2000, updateTime: T0 + 7000 })] };
    const day = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date(ms));
    const { r, h } = await run(readCmd, { keyword: 'xhs-test', 'created-from': day(T0), 'created-to': day(T0), sort: 'create_time:desc', category: ['3:c3'], 'page-size': '10' }, cfg);
    const sent = h.seen[0].body;
    assert.deepEqual(Object.keys(sent), ['pageNo', 'pageSize', 'searchParam', 'sortField', 'order']);
    assert.deepEqual(Object.keys(sent.searchParam), ['keyword', 'createTimeFrom', 'createTimeTo', 'lvl3CategoryIds', 'topCategoryIds'].filter((k) => k !== 'topCategoryIds'));
    assert.deepEqual([sent.pageSize, sent.sortField, sent.order, sent.searchParam.lvl3CategoryIds], [10, 'create_time', 'desc', ['c3']]);
    assert.deepEqual(r.drafts.map((d) => d.id), ['D-1', 'D-2']);
    const by = Object.fromEntries(r.filtersChecked.map((e) => [e.filter, e]));
    assert.deepEqual([by.keyword.verdict, by.keyword.rows_checked, by['created window'].verdict, by.sort.verdict, by.sort.rows_checked, by.category.verdict], ['verified', 2, 'verified', 'verified', 2, 'unverified']);
    assert.deepEqual(r.filters.categories, ['3:c3']);
});

test('product-drafts: several pages with --all; a platform that ignores the page size or the sort is caught', async () => {
    const many = Array.from({ length: 23 }, (_, i) => draft(`D-${100 + i}`, `xhs-test n${i}`, { createTime: T0 + i * 1000 }));
    const all = await run(readCmd, { all: true, 'page-size': '10' }, { drafts: many });
    assert.deepEqual([all.r.total, all.r.read, all.r.pages, all.r.complete], [23, 23, 3, true]);
    assert.deepEqual(all.h.seen.map((s) => s.body.pageNo), [1, 2, 3]);
    const one = await run(readCmd, { 'page-size': '10' }, { drafts: many });
    assert.deepEqual([one.r.read, one.r.pages, one.r.complete, one.r.stop], [10, 1, false, 'page-cap']);
    // a platform that answers every row whatever pageSize says
    const greedy = harness((r) => ok({ draftIds: many.map((d) => d.id), productDrafts: many, total: many.length }));
    await assert.rejects(() => readCmd.run({ 'page-size': '10' }, greedy.ctx), (e) => mismatch(e) && /23 rows; 10 were asked for/.test(e.message));
    // a platform that does not sort
    const unsorted = harness((r) => ok({ draftIds: ['A', 'B'], total: 2, productDrafts: [draft('A', 'x', { createTime: 1 }), draft('B', 'y', { createTime: 9 })] }));
    await assert.rejects(() => readCmd.run({ sort: 'create_time:desc' }, unsorted.ctx), mismatch);
});

test('product-drafts: a changed answer is an error, not an empty list; options are checked before anything is sent', async () => {
    for (const data of [{ productDrafts: [] }, { total: 4 }, { total: 1, productDrafts: [{ name: 'x' }] }, { total: 'many', productDrafts: [] }]) {
        const h = harness(() => ok(data));
        await assert.rejects(() => readCmd.run({}, h.ctx), mismatch, JSON.stringify(data));
    }
    const failing = harness(() => ({ code: -1, success: false, msg: '服务异常' }));
    await assert.rejects(() => readCmd.run({}, failing.ctx), (e) => e.code === 'PLATFORM_ERROR' && /服务异常/.test(e.message) || /code -1/.test(e.message));
    for (const bad of [{ keyword: '' }, { 'page-size': '15' }, { 'page-size': '100' }, { sort: 'name:asc' }, { category: ['abc'] }, { 'created-from': 'x' }, { 'created-from': '2026-10-09', 'created-to': '2026-10-01' }, { all: true, pages: '2' }]) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => readCmd.run(bad, h.ctx), usage, JSON.stringify(bad));
        assert.equal(h.seen.length, 0);
    }
});

// ════════ product-draft (write) ════════

test('previews: the exact request of each action, nothing read, nothing sent; create and update list what cannot be read back', async () => {
    const c = await run(writeCmd, { action: 'create', title: 'xhs-test 草稿一', category: CAT }, {});
    const u = await run(writeCmd, { action: 'update', id: 'D-9', title: 'xhs-test 草稿二', category: CAT }, {});
    const d = await run(writeCmd, { action: 'delete', id: 'D-9' }, {});
    for (const x of [c, u, d]) assert.deepEqual([x.h.seen.length, x.r.executed, x.r.summary.overall], [0, false, 'PREVIEW_ONLY']);
    assert.equal(c.r.items[0].request.url, 'https://ark.xiaohongshu.com/api/edith/product/create_product_drafts');
    assert.deepEqual(c.r.items[0].request.body, createBody({ categoryId: CAT, title: 'xhs-test 草稿一' }));
    assert.equal(u.r.items[0].request.url, 'https://ark.xiaohongshu.com/api/edith/product/save_product_drafts');
    assert.deepEqual(u.r.items[0].request.body, saveBody({ categoryId: CAT, title: 'xhs-test 草稿二', draftId: 'D-9' }));
    assert.equal(d.r.items[0].request.url, 'https://ark.xiaohongshu.com/api/edith/product/batch_delete_draft');
    assert.deepEqual(d.r.items[0].request.body, { productDraftIds: ['D-9'], channel: 2 });
    assert.deepEqual([c.r.write.id, u.r.write.id, d.r.write.id], ['product.draft.create', 'product.draft.save', 'product.draft.delete']);
    assert.deepEqual([c.r.write.risk, c.r.write.validatedLive], ['internal', true]);
    assert.deepEqual(c.r.items[0].cannotVerify.map((x) => x.field), ['draft.categoryId', 'draft form content']);
    assert.deepEqual(u.r.items[0].cannotVerify.map((x) => x.field), ['draft.categoryId', 'draft form content']);
    assert.equal('cannotVerify' in d.r.items[0], false);
    assert.equal('undo' in c.r.items[0], false, 'a draft that does not exist yet has no id to undo');
    assert.deepEqual([c.r.title, c.r.categoryId, u.r.id], ['xhs-test 草稿一', CAT, 'D-9']);
    // the preview of a numeric id is the id as given (text); the id is settled from the list once it is read
    assert.equal(d.r.items[0].targetId, 'D-9');
});

test('create: the box is searched for the name, ONE POST as the page sends it, the box is read again — the new draft is there with its name (ACCEPTED_UNVERIFIED: the category and the form are not on the list)', async () => {
    const { r, h, st, out } = await run(writeCmd, { action: 'create', title: 'xhs-test 草稿', category: CAT, execute: true }, { drafts: [draft('D-1', 'SECRET-REAL')] });
    assert.deepEqual(verbs(h), [FREEZE, LIST, 'POST create_product_drafts', LIST]);
    assert.deepEqual(h.seen[0].body, {});
    assert.deepEqual(h.seen[1].body, { pageNo: 1, pageSize: 50, searchParam: { keyword: 'xhs-test 草稿' }, sortField: 'create_time', order: 'desc' });
    assert.equal(h.seen[2].rawBody, JSON.stringify(createBody({ categoryId: CAT, title: 'xhs-test 草稿' })));
    assert.deepEqual(h.seen[3].body, h.seen[1].body);
    const it = r.items[0];
    assert.deepEqual([it.outcome, out.exitCode, st.drafts.length, it.targetId], ['ACCEPTED_UNVERIFIED', 1, 2, `DRAFT-${st.next}`]);
    assert.deepEqual(it.readBack.matched, ['present', 'name', 'singleGood', 'deleted']);
    assert.deepEqual([it.readBack.mismatched, it.readBack.unverified], [[], []]);
    assert.equal(it.readBack.info.productDraftId, `DRAFT-${st.next}`, 'the id the platform gave is on the row');
    assert.match(it.readBack.info.found, /by the id the answer gave/);
    assert.deepEqual(it.readBack.cannotVerify.map((x) => x.field), ['draft.categoryId', 'draft form content']);
    assert.match(it.detail, /sent but not verifiable: draft\.categoryId, draft form content/);
    assert.deepEqual(it.answer.dataKeys, ['productDraftId']);
    assert.equal(it.undo, `xhs product-draft --action delete --id DRAFT-${st.next} --execute`);
    assert.deepEqual(it.state, { sameNameDrafts: { before: 0, afterFound: true } });
    assert.equal(r.title, 'xhs-test 草稿');
    assert.equal(JSON.stringify(r).includes('SECRET'), false);
    assert.equal(h.notes.some((n) => /\[WRITE\]/.test(n)), true);
});

test('create: a draft of that name already in the box → NO_CHANGE_NEEDED and nothing is written; a deleted one does not count; the keyword may be ignored by the platform', async () => {
    const same = await run(writeCmd, { action: 'create', title: 'xhs-test one', category: CAT, execute: true }, { drafts: [draft('D-5', 'xhs-test one')] });
    assert.deepEqual([same.r.items[0].outcome, same.st.writes.length, same.h.seen.length, same.out.exitCode], ['NO_CHANGE_NEEDED', 0, 2, 0]);
    const deleted = await run(writeCmd, { action: 'create', title: 'xhs-test one', category: CAT, execute: true }, { drafts: [draft('D-5', 'xhs-test one', { status: '-1' })] });
    assert.deepEqual([deleted.r.items[0].outcome, deleted.st.writes.length], ['ACCEPTED_UNVERIFIED', 1]);
    assert.deepEqual(deleted.r.items[0].state, { sameNameDrafts: { before: 0, afterFound: true } }, 'a deleted draft of that name is not counted');
    const mixed = await run(writeCmd, { action: 'create', title: 'xhs-test one', category: CAT, execute: true }, { keyword: 'ignore', drafts: [draft('D-7', 'SECRET-REAL'), draft('D-8', 'xhs-test one', { status: '-1' }), draft('D-9', 'xhs-test other')] });
    assert.deepEqual(mixed.r.items[0].state, { sameNameDrafts: { before: 0, afterFound: true } }, 'only live drafts with exactly this name');
    const ignored = await run(writeCmd, { action: 'create', title: 'xhs-test one', category: CAT, execute: true }, { keyword: 'ignore', drafts: [draft('D-5', 'xhs-test one'), draft('D-6', 'SECRET-REAL')] });
    assert.deepEqual([ignored.r.items[0].outcome, ignored.st.writes.length], ['NO_CHANGE_NEEDED', 0], 'the name is compared on every row the read returns');
});

test('create: a list that lags the write is read again (only reads are repeated); the answer without a draft id is told by the one new row with the name', async () => {
    const lag = await run(writeCmd, { action: 'create', title: 'xhs-test lag', category: CAT, execute: true }, { lag: 2 });
    assert.equal(lag.st.writes.length, 1, 'the write is never repeated');
    assert.deepEqual(verbs(lag.h), [FREEZE, LIST, 'POST create_product_drafts', LIST, LIST, LIST]);
    assert.deepEqual([lag.r.items[0].outcome, lag.r.items[0].readBack.reads, lag.h.sleeps], ['ACCEPTED_UNVERIFIED', 3, [1500, 1500]]);
    assert.deepEqual(lag.r.items[0].readBack.matched, ['present', 'name', 'singleGood', 'deleted']);
    const noId = await run(writeCmd, { action: 'create', title: 'xhs-test noid', category: CAT, execute: true }, { omitId: true });
    assert.deepEqual(noId.r.items[0].readBack.matched, ['present', 'name', 'singleGood', 'deleted']);
    assert.equal(noId.r.items[0].targetId, `DRAFT-${noId.st.next}`);
    assert.match(noId.r.items[0].readBack.info.found, /no productDraftId/);
    assert.equal('productDraftId' in noId.r.items[0].readBack.info, false, 'there is no id to report');
    // no id in the answer AND a read-back that cannot be read: the row has no id to give, and nothing crashes
    const noIdBroken = await run(writeCmd, { action: 'create', title: 'xhs-test noid2', category: CAT, execute: true }, { omitId: true, afterBroken: 'error' });
    const nb = noIdBroken.r.items[0];
    assert.deepEqual([nb.outcome, nb.targetId, 'productDraftId' in nb.readBack.info, 'undo' in nb], ['ACCEPTED_UNVERIFIED', null, false, false]);
    assert.match(nb.readBack.info.readBackFailed, /服务异常/);
    assert.match(nb.recheck, /xhs product-drafts --keyword "xhs-test noid2"/);
});

test('create: ok but nothing appears → ACCEPTED_UNVERIFIED with the recheck read and no second send; an answer with a failure row is read back all the same; the outer no → FAILED', async () => {
    const ignored = await run(writeCmd, { action: 'create', title: 'xhs-test x', category: CAT, execute: true }, { ignore: true });
    const it = ignored.r.items[0];
    assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(it.readBack.unverified, ['name', 'singleGood', 'deleted']);
    assert.deepEqual(it.readBack.mismatched.map((m) => m.field), ['present']);
    assert.match(it.recheck, /xhs product-drafts --keyword "xhs-test x"/);
    assert.equal(ignored.st.writes.length, 1);
    assert.equal(ignored.out.exitCode, 1);
    assert.equal(ignored.h.sleeps.length, 4, 'the read was repeated four times after the write, the write once');
    const row = [{ id: 'D-1', name: 'SECRET-NAME', message: '草稿数量已达上限', extendAttrs: { errCode: '309' } }];
    // a failure row next to a draft that IS there: the content cannot be read back, so (src/write-plan.mjs) this is not OBSERVED_DESIRED_STATE — it is FAILED, with the new draft's id on the row
    const refusedButThere = await run(writeCmd, { action: 'create', title: 'xhs-test y', category: CAT, execute: true }, { failData: row });
    assert.equal(refusedButThere.r.items[0].outcome, 'FAILED');
    assert.deepEqual([refusedButThere.r.items[0].targetId, refusedButThere.r.items[0].state.sameNameDrafts.afterFound], [`DRAFT-${refusedButThere.st.next}`, true]);
    assert.deepEqual(refusedButThere.r.items[0].readBack.matched, ['present', 'name', 'singleGood', 'deleted']);
    assert.equal(JSON.stringify(refusedButThere.r).includes('SECRET'), false);
    const refusedNotThere = await run(writeCmd, { action: 'create', title: 'xhs-test y', category: CAT, execute: true }, { failData: row, ignore: true });
    assert.equal(refusedNotThere.r.items[0].outcome, 'FAILED');
    assert.match(refusedNotThere.r.items[0].detail, /refused the object: D-1: 草稿数量已达上限 \[309\]/);
    assert.equal(JSON.stringify(refusedNotThere.r).includes('SECRET'), false);
    const no = await run(writeCmd, { action: 'create', title: 'xhs-test z', category: CAT, execute: true }, { answer: { code: -1, success: false, msg: '无权限' } });
    assert.deepEqual([no.r.items[0].outcome, no.out.exitCode], ['FAILED', 1]);
    assert.match(no.r.items[0].detail, /无权限/);
});

test('a read-back that cannot be read or understood keeps the id of what was made — ACCEPTED_UNVERIFIED with the id and the undo, asked once; a login stops the run', async () => {
    for (const afterBroken of ['schema', 'error']) {
        const c = await run(writeCmd, { action: 'create', title: 'xhs-test broken', category: CAT, execute: true }, { afterBroken });
        const it = c.r.items[0];
        assert.deepEqual([it.outcome, c.out.exitCode, c.st.writes.length], ['ACCEPTED_UNVERIFIED', 1, 1], afterBroken);
        assert.deepEqual(verbs(c.h), [FREEZE, LIST, 'POST create_product_drafts', LIST], 'the failed read-back is not repeated by the settle loop');
        assert.equal(it.targetId, `DRAFT-${c.st.next}`);
        assert.equal(it.readBack.info.productDraftId, `DRAFT-${c.st.next}`);
        assert.match(it.readBack.info.readBackFailed, afterBroken === 'schema' ? /no usable id/ : /服务异常/);
        assert.equal(it.undo, `xhs product-draft --action delete --id DRAFT-${c.st.next} --execute`);
        assert.match(it.recheck, /xhs product-drafts --keyword/);
        assert.deepEqual(it.readBack.unverified, ['present', 'name', 'singleGood', 'deleted']);
    }
    const u = await run(writeCmd, { action: 'update', id: 'D-2', title: 'xhs-test new', category: CAT, execute: true }, { afterBroken: 'error', drafts: [draft('D-2', 'xhs-test old')] });
    assert.deepEqual([u.r.items[0].outcome, u.r.items[0].targetId, u.r.items[0].readBack.unverified], ['ACCEPTED_UNVERIFIED', 'D-2', ['present', 'name', 'deleted', 'savedAfter']]);
    const d = await run(writeCmd, { action: 'delete', id: 'D-2', execute: true }, { afterBroken: 'schema', drafts: [draft('D-2', 'xhs-test old')] });
    assert.deepEqual([d.r.items[0].outcome, d.r.items[0].readBack.unverified], ['ACCEPTED_UNVERIFIED', ['deleted']]);
    // a login answer is never swallowed: the run stops with the login exit code
    const lost = await run(writeCmd, { action: 'create', title: 'xhs-test lost', category: CAT, execute: true }, { afterBroken: 'login' });
    assert.equal(lost.out.exitCode, 77);
    assert.equal(lost.r.stopped.code, 'SESSION_EXPIRED');
    assert.equal(lost.st.writes.length, 1);
});

test('update: the draft is found by id among the xhs-test drafts, ONE save with the draft id as itemId, the box is read back — new name and a later update time; the undo saves the old title', async () => {
    const cfg = { drafts: [draft('D-1', 'SECRET-REAL'), draft('D-2', 'xhs-test old', { updateTime: T0 + 5 })] };
    const { r, h, st } = await run(writeCmd, { action: 'update', id: 'D-2', title: 'xhs-test new', category: CAT, execute: true }, cfg);
    assert.deepEqual(verbs(h), [FREEZE, LIST, 'POST save_product_drafts', LIST]);
    assert.deepEqual(h.seen[1].body, { pageNo: 1, pageSize: 50, searchParam: { keyword: 'xhs-test' }, sortField: 'create_time', order: 'desc' });
    assert.equal(h.seen[2].rawBody, JSON.stringify(saveBody({ categoryId: CAT, title: 'xhs-test new', draftId: 'D-2' })));
    assert.deepEqual(st.drafts.map((d) => d.name), ['SECRET-REAL', 'xhs-test new']);
    const it = r.items[0];
    assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(it.readBack.matched, ['present', 'name', 'deleted', 'savedAfter']);
    assert.deepEqual(it.readBack.cannotVerify.map((x) => x.field), ['draft.categoryId', 'draft form content']);
    assert.equal(it.targetId, 'D-2');
    assert.equal(it.undo, `xhs product-draft --action update --id D-2 --title "xhs-test old" --category ${CAT} --execute   (saves the title-only form again)`);
    assert.deepEqual(Object.keys(it.state), ['updatedAt']);
    assert.equal(JSON.stringify(r).includes('SECRET'), false);
});

test('update: a draft the keyword search misses is found in the whole box; a numeric id goes as the list returned it', async () => {
    const cfg = { keyword: 'exact', numericIds: true, drafts: [draft(31, 'SECRET-REAL'), draft(32, 'xhs-test old')] };
    const { r, h } = await run(writeCmd, { action: 'update', id: '32', title: 'xhs-test new', category: CAT, execute: true }, cfg);
    assert.deepEqual(verbs(h), [FREEZE, LIST, LIST, 'POST save_product_drafts', LIST]);
    assert.deepEqual(h.seen[1].body.searchParam, { keyword: 'xhs-test' });
    assert.equal(h.seen[2].body.searchParam, undefined, 'the second read is the whole box');
    assert.deepEqual([h.seen[2].body.sortField, h.seen[2].body.order], ['create_time', 'desc'], 'newest first, so that paging is the same on every page');
    assert.equal(h.seen[3].body.draft.itemId, 32, 'a number stays a number');
    assert.equal(h.seen[4].body.searchParam, undefined, 'the read-back uses the way the draft was found');
    assert.equal(r.items[0].targetId, '32');
});

test('update / delete: only xhs-test drafts — a real draft, a deleted one, a union one, one that is not there are refused before anything is sent (and no name is printed)', async () => {
    const cfg = { drafts: [draft('R-1', 'SECRET-REAL'), draft('T-1', 'xhs-test one', { status: '-1' }), draft('U-1', 'xhs-test union', { productUnionType: 1 }), draft('T-2', 'xhs-test two')] };
    for (const [opts, re] of [
        [{ action: 'update', id: 'R-1', title: 'xhs-test x', category: CAT }, /not an xhs-test draft/],
        [{ action: 'update', id: 'T-1', title: 'xhs-test x', category: CAT }, /is deleted/],
        [{ action: 'update', id: 'U-1', title: 'xhs-test x', category: CAT }, /组合品/],
        [{ action: 'update', id: 'NOPE', title: 'xhs-test x', category: CAT }, /no draft with the id NOPE/],
        [{ action: 'delete', id: 'R-1' }, /not an xhs-test draft/],
    ]) {
        const { r, st, out } = await run(writeCmd, { ...opts, execute: true }, cfg);
        assert.deepEqual([r.items[0].outcome, st.writes.length, out.exitCode], ['STATE_CONFLICT', 0, 1], JSON.stringify(opts));
        assert.match(r.items[0].detail, re);
        assert.equal(JSON.stringify(r).includes('SECRET'), false);
    }
    const same = await run(writeCmd, { action: 'update', id: 'T-2', title: 'xhs-test two', category: CAT, execute: true }, cfg);
    assert.deepEqual([same.r.items[0].outcome, same.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
});

test('delete: ONE POST with the id and channel 2; the row gone (hard delete) or kept with status -1 (soft) is VERIFIED_SUCCESS; a row still live is not', async () => {
    const cfg = { drafts: [draft('D-1', 'SECRET-REAL'), draft('D-2', 'xhs-test bye')] };
    const hard = await run(writeCmd, { action: 'delete', id: 'D-2', execute: true }, { ...cfg, hardDelete: true });
    assert.deepEqual(verbs(hard.h), [FREEZE, LIST, 'POST batch_delete_draft', LIST]);
    assert.equal(hard.h.seen[2].rawBody, '{"productDraftIds":["D-2"],"channel":2}');
    assert.deepEqual([hard.r.items[0].outcome, hard.out.exitCode], ['VERIFIED_SUCCESS', 0]);
    assert.deepEqual(hard.r.items[0].readBack.matched, ['deleted']);
    assert.match(hard.r.items[0].readBack.info.how, /no longer in the draft box/);
    assert.equal(hard.r.items[0].undo, 'xhs product-draft --action create --title "xhs-test bye" --category <the leaf category> --execute   (a new draft with a new id)', 'a create again: a new id, a title-only form');
    assert.equal('undo' in (await run(writeCmd, { action: 'delete', id: 'D-2' }, cfg)).r.items[0], false, 'a preview has not read the name');
    const soft = await run(writeCmd, { action: 'delete', id: 'D-2', execute: true }, cfg);
    assert.equal(soft.r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.match(soft.r.items[0].readBack.info.how, /status -1/);
    assert.deepEqual(soft.st.drafts.map((d) => [d.id, d.status]), [['D-1', '0'], ['D-2', '-1']]);
    const ignored = await run(writeCmd, { action: 'delete', id: 'D-2', execute: true }, { ...cfg, ignore: true });
    assert.equal(ignored.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(ignored.r.items[0].readBack.mismatched.map((m) => m.field), ['deleted']);
    assert.match(ignored.r.items[0].recheck, /xhs product-drafts --keyword xhs-test/);
    assert.equal(ignored.st.writes.length, 1);
    assert.equal(JSON.stringify([hard.r, soft.r, ignored.r]).includes('SECRET'), false);
});

test('delete: already deleted, or not in a box read to its end → NO_CHANGE_NEEDED; not in a box read only in part → STATE_CONFLICT; nothing is sent for any of them', async () => {
    const gone = await run(writeCmd, { action: 'delete', id: 'D-1', execute: true }, { drafts: [draft('D-1', 'xhs-test x', { status: '-1' })] });
    assert.deepEqual([gone.r.items[0].outcome, gone.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
    const absent = await run(writeCmd, { action: 'delete', id: 'NOPE', execute: true }, { drafts: [draft('D-1', 'SECRET-REAL')] });
    assert.deepEqual([absent.r.items[0].outcome, absent.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
    assert.deepEqual(verbs(absent.h), [FREEZE, LIST, LIST], 'the keyword search first, then the whole box');
    // a box of more than 500 drafts is not read to its end: absence is not proven
    const many = Array.from({ length: 520 }, (_, i) => draft(`M-${i}`, `SECRET-${i}`));
    const big = await run(writeCmd, { action: 'delete', id: 'NOPE', execute: true }, { drafts: many });
    assert.deepEqual([big.r.items[0].outcome, big.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(big.r.items[0].detail, /not complete/);
});

test('a frozen shop: every action is a STATE_CONFLICT with the page\'s reason and nothing is written — but "already so" stays NO_CHANGE_NEEDED; an unreadable freeze answer stops the run', async () => {
    const cfg = { freeze: true, drafts: [draft('T-1', 'xhs-test one'), draft('T-2', 'xhs-test gone', { status: '-1' })] };
    for (const opts of [{ action: 'create', title: 'xhs-test new', category: CAT }, { action: 'update', id: 'T-1', title: 'xhs-test two', category: CAT }, { action: 'delete', id: 'T-1' }]) {
        const { r, st, out } = await run(writeCmd, { ...opts, execute: true }, cfg);
        assert.deepEqual([r.items[0].outcome, st.writes.length, out.exitCode], ['STATE_CONFLICT', 0, 1], JSON.stringify(opts));
        assert.match(r.items[0].detail, /店铺被冻结/);
    }
    const same = await run(writeCmd, { action: 'create', title: 'xhs-test one', category: CAT, execute: true }, cfg);
    assert.equal(same.r.items[0].outcome, 'NO_CHANGE_NEEDED');
    const gone = await run(writeCmd, { action: 'delete', id: 'T-2', execute: true }, cfg);
    assert.equal(gone.r.items[0].outcome, 'NO_CHANGE_NEEDED');
    // the freeze answer must be the page's shape: an inner verdict and a boolean
    for (const freezeAnswer of [{ sellerFreeze: false }, { response: { success: true }, sellerFreeze: 'no' }, { response: { success: false, code: 5, msg: 'x' }, sellerFreeze: false }]) {
        const { r, st } = await run(writeCmd, { action: 'create', title: 'xhs-test new', category: CAT, execute: true }, { freezeAnswer });
        assert.deepEqual([r.items[0].outcome, r.items[0].notSent, st.writes.length], ['FAILED', true, 0], JSON.stringify(freezeAnswer));
        assert.match(r.items[0].detail, /could not be read/);
    }
    // the freeze check is the page's own read: POST check_freeze with an empty body
    const ok1 = await run(writeCmd, { action: 'create', title: 'xhs-test fresh', category: CAT, execute: true }, {});
    assert.deepEqual([ok1.h.seen[0].pathname, ok1.h.seen[0].rawBody], ['/api/edith/product/check_freeze', '{}']);
});

test('a box that cannot be read stops the write before anything is sent; every request is made as itemark', async () => {
    const bad = await run(writeCmd, { action: 'create', title: 'xhs-test x', category: CAT, execute: true }, { listFail: '服务异常' });
    assert.deepEqual([bad.r.items[0].outcome, bad.r.items[0].notSent, bad.st.writes.length], ['FAILED', true, 0]);
    assert.match(bad.r.items[0].detail, /could not be read.*服务异常|could not be read/);
    const p = platform({ drafts: [draft('D-1', 'xhs-test a')] });
    const h = harness(p.handler);
    const apps = [];
    const make = h.ctx.transportFactory;
    h.ctx.transportFactory = (...a) => {
        const t = make(...a);
        const request = t.request.bind(t);
        t.request = (r, opts) => { apps.push(opts?.app); return request(r, opts); };
        return t;
    };
    await writeCmd.run({ action: 'update', id: 'D-1', title: 'xhs-test b', category: CAT, execute: true }, h.ctx);
    await readCmd.run({}, h.ctx);
    assert.equal(apps.length, 5);
    assert.deepEqual([...new Set(apps)], ['itemark']);
});

test('usage is checked before anything is read or sent; a write never goes over direct HTTP', async () => {
    const bad = [{}, { action: 'move' }, { action: 'create', category: CAT }, { action: 'create', title: 'xhs-test x' }, { action: 'create', title: 'plain', category: CAT }, { action: 'create', title: 'xhs-test x', category: 'a b' },
        { action: 'create', title: 'xhs-test x', category: CAT, id: 'D-1' }, { action: 'create', title: `xhs-test ${'a'.repeat(60)}`, category: CAT }, { action: 'create', title: 'xhs-test x\ny', category: CAT },
        { action: 'update', title: 'xhs-test x', category: CAT }, { action: 'update', id: 'D-1', category: CAT }, { action: 'update', id: 'D-1', title: 'xhs-test x' }, { action: 'update', id: 'D-1', title: 'plain', category: CAT },
        { action: 'update', id: 'a b', title: 'xhs-test x', category: CAT }, { action: 'delete' }, { action: 'delete', id: 'D-1', title: 'xhs-test x' }, { action: 'delete', id: 'D-1', category: CAT }, { action: 'delete', id: '' }];
    for (const opts of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => writeCmd.run({ ...opts, execute: true }, h.ctx), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
    // the words matter: each missing piece names itself
    for (const [opts, re] of [[{ action: 'update', title: 'xhs-test x', category: CAT }, /update takes --id/], [{ action: 'delete' }, /delete takes --id/], [{ action: 'delete', id: 'D-1', title: 'xhs-test x' }, /delete takes --id/],
        [{ action: 'create', title: 'xhs-test x', category: CAT, id: 'D-1' }, /create takes --title and --category/], [{ action: 'move' }, /--action must be create, update or delete/]]) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => writeCmd.run({ ...opts, execute: true }, h.ctx), (e) => usage(e) && re.test(e.message), JSON.stringify(opts));
    }
    // an empty site id is not "no site given"
    const hs = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => writeCmd.run({ action: 'create', title: 'xhs-test x', category: CAT, site: '' }, hs.ctx), usage);
    await assert.rejects(() => readCmd.run({ site: '' }, hs.ctx), usage);
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => writeCmd.run({ action: 'create', title: 'xhs-test x', category: CAT, execute: true, transport: 'http' }, h.ctx), usage);
    assert.deepEqual([h.seen.length, h.notes], [0, []]);
    // the previews do not need the browser or a transport at all
    const pre = await writeCmd.run({ action: 'create', title: 'xhs-test x', category: CAT, transport: 'http' }, h.ctx);
    assert.equal(pre.result.executed, false);
});

test('through the CLI: bad options exit 2 without touching the browser; the previews need no browser; both commands are listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['product-draft'], ['product-draft', '--action', 'create'], ['product-draft', '--action', 'create', '--title', 'plain', '--category', CAT], ['product-draft', '--action', 'delete'],
            ['product-drafts', '--page-size', '15'], ['product-drafts', '--sort', 'name:asc'], ['product-drafts', '--keyword', '']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(['product-draft', '--action', 'create', '--title', 'xhs-test x', '--category', CAT], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.equal(JSON.parse(pre.stdout).items[0].request.body.draft.categoryId, CAT);
        const help = (await cli(['--help'], {})).stdout;
        assert.match(help, /\n  product-drafts /);
        assert.match(help, /\n  product-draft /);
        assert.match((await cli(['product-draft', '--help'], {})).stdout, /xhs-test/);
        assert.match((await cli(['product-drafts', '--help'], {})).stdout, /--keyword/);
    } finally { await chrome.close(); }
});
