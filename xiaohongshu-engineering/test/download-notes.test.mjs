// 数据中心 下载中心 (download-records) and 指标注释 (metric-notes) against simulated endpoints: what they send (method, path, query in the page's order, the x-subsystem header), what they
// return, hide and refuse. Nothing is created: no report, no export task, no interrupt, no file download — and the account has no download record, so the row shape is the page code's.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TASK_STATUS, downloadPage, downloadQuery, taskRow } from '../src/ark/download-center.mjs';
import { BATCH_SIZE, batchPage, batchQuery, declaredIds, metricEntry, moduleInTree, moduleTree, parseIds, parseModule, searchPage, searchQuery } from '../src/ark/metric-dictionary.mjs';
import { metricReference } from '../src/ark/datacenter-semantics.mjs';
import * as downloadCmd from '../src/commands/download-records.mjs';
import * as notesCmd from '../src/commands/metric-notes.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness } from './support/datacenter-platform.mjs';

const NOW = new Date('2026-09-29T08:00:00Z');
const usage = (e) => e.code === 'USAGE' && e.exitCode === 2;
const mismatch = (e) => e.code === 'SCHEMA_MISMATCH';
const sec = (iso) => Math.floor(Date.parse(iso) / 1000);
const ok = (data) => ({ code: 0, success: true, msg: '成功', data });

// ════════ 下载记录 ════════

const task = (id, over = {}) => ({
    id, status: 3, createTime: sec('2026-09-29T07:30:00Z'), audit: { name: 'OPERATOR NAME ZZZ' }, result: { fileUrl: `https://example.invalid/${id}?sig=SECRETSIG`, fileNameAlias: `导出-${id}.xlsx` }, ...over,
});

/** The download-centre list as the page asks for it (page_no, page_size, type 2, module_name ark_data_center, header x-subsystem: ark); `tasks` are the shop's records, newest first. */
function downloads(cfg = {}) {
    const tasks = cfg.tasks ?? [];
    return (r) => {
        if (r.method !== 'GET' || r.path !== 'long_task/task/list/keyword') throw new Error(`unexpected request ${r.method} ${r.path}`);
        const q = new URLSearchParams(r.search);
        if (r.headers['x-subsystem'] !== 'ark') return { code: -1, success: false, msg: 'x-subsystem is required' };
        if (q.get('type') !== '2' || q.get('module_name') !== 'ark_data_center') return { code: 0, success: true, msg: '成功', data: { tasks: [], total: 0 } };
        const page = cfg.repeatPage ? 1 : Number(q.get('page_no'));
        const size = Number(q.get('page_size'));
        const data = { total: tasks.length + (cfg.totalOff ?? 0) };
        if (!cfg.omitTasks) data.tasks = tasks.slice((page - 1) * size, page * size);
        if (cfg.omitTotal) delete data.total;
        return ok(data);
    };
}
const runDownload = async (opts, cfg) => { const h = harness(downloads(cfg), { now: NOW }); const out = await downloadCmd.run(opts, h.ctx); return { out, h, r: out.result }; };

test('the download centre is asked as the page asks: GET, page_no / page_size / type 2 / module_name in that order, header x-subsystem: ark, no body — and an empty account is an empty list', async () => {
    const { h, r, out } = await runDownload({}, {});
    assert.equal(h.seen.length, 1);
    assert.deepEqual([h.seen[0].method, h.seen[0].path, h.seen[0].search, h.seen[0].rawBody], ['GET', 'long_task/task/list/keyword', '?page_no=1&page_size=20&type=2&module_name=ark_data_center', null]);
    assert.equal(h.seen[0].headers['x-subsystem'], 'ark');
    assert.deepEqual([r.total, r.read, r.complete, r.records, r.problems, r.stop], [0, 0, true, [], [], 'empty-page']);
    assert.deepEqual(r.statuses, TASK_STATUS);
    assert.match(r.units.createTime, /epoch seconds/);
    assert.match(r.gaps.join(), /the account has no record/);
    assert.equal(out.sensitive, false);
});

test('a record: file name, creation time in Beijing time, the status the page names, whether the page would still enable 下载 — and neither the operator\'s name nor the file link', async () => {
    const tasks = [
        task('T1'),                                                                                        // generated 30 minutes ago: the link is fresh
        task('T2', { createTime: sec('2026-09-29T05:59:00Z') }),                                          // generated over 2 hours ago
        task('T3', { status: 1, result: undefined }),                                                     // being generated: no file yet
        task('T4', { status: 5, bizType: 'x', extra: { a: 1 } }),                                         // failed, with fields the page does not read
    ];
    const { r, out } = await runDownload({}, { tasks });
    assert.deepEqual(r.records.map((x) => [x.id, x.status, x.statusName, x.hasFile, x.linkFresh]), [['T1', 3, '已生成', true, true], ['T2', 3, '已生成', true, false], ['T3', 1, '生成中', false, false], ['T4', 5, '生成失败', true, false]]);
    assert.equal(r.records[0].createdAt, '2026-09-29 15:30:00', 'the same instant in Beijing time');
    assert.equal(r.records[0].createTime, sec('2026-09-29T07:30:00Z'));
    assert.equal(r.records[0].fileName, '导出-T1.xlsx');
    assert.deepEqual(r.records[3].otherFields, ['bizType', 'extra'], 'fields the page does not read are named, never their values');
    assert.equal(r.records[2].fileName, null);
    const text = JSON.stringify(r);
    for (const secret of ['OPERATOR NAME ZZZ', 'SECRETSIG', 'example.invalid', 'fileUrl']) assert.equal(text.includes(secret), false, `${secret} is not in the default output`);
    assert.equal(out.sensitive, false);
    assert.deepEqual([r.total, r.read, r.complete, r.problems], [4, 4, true, []]);
});

test('--raw returns the operator and the file link and marks the result sensitive; without a record there is nothing sensitive to mark', async () => {
    const { r, out, h } = await runDownload({ raw: true }, { tasks: [task('T1')] });
    assert.deepEqual([r.records[0].operator, r.records[0].fileUrl], ['OPERATOR NAME ZZZ', 'https://example.invalid/T1?sig=SECRETSIG']);
    assert.equal(out.sensitive, true);
    assert.equal(h.notes.filter((n) => /^\[RAW\]/.test(n)).length, 1);
    assert.equal((await runDownload({ raw: true }, {})).out.sensitive, false);
});

test('a record that does not add up is reported, one that is not a record is refused: an unknown status, milliseconds for seconds, no audit; no id, no status, no createTime, no list, no total', async () => {
    const odd = await runDownload({}, { tasks: [task('T1', { status: 9 }), task('T2', { createTime: sec('2026-09-29T07:30:00Z') * 1000 }), task('T3', { audit: undefined })] });
    assert.equal(odd.r.records[0].statusName, null);
    assert.equal(odd.r.complete, false);
    const text = odd.r.problems.join(' | ');
    assert.match(text, /record T1: status 9 is not one of the page's/);
    assert.match(text, /record T2: createTime \d+ looks like milliseconds/);
    assert.match(text, /record T3: no audit object/);
    for (const [bad, re] of [[{ id: undefined }, /no id/], [{ status: 'done' }, /no integer status/], [{ status: undefined }, /no integer status/], [{ createTime: undefined }, /no createTime in seconds/], [{ createTime: '2026' }, /no createTime in seconds/], [{ createTime: 0 }, /no createTime in seconds/]]) {
        await assert.rejects(() => runDownload({}, { tasks: [task('T1', bad)] }), (e) => mismatch(e) && re.test(e.message), JSON.stringify(bad));
    }
    await assert.rejects(() => runDownload({}, { tasks: ['x'] }), mismatch);
    await assert.rejects(() => runDownload({}, { omitTasks: true }), (e) => mismatch(e) && /no "tasks" list; a missing list is not an empty result/.test(e.message));
    await assert.rejects(() => runDownload({}, { omitTotal: true }), (e) => mismatch(e) && /no numeric "total"/.test(e.message));
    assert.throws(() => downloadPage(null), mismatch);
    assert.throws(() => downloadPage({ tasks: [], total: -1 }), mismatch);
    assert.throws(() => taskRow({ id: 'T', status: 3, createTime: 1, audit: {} }, { now: NOW }) && taskRow(null), mismatch);
});

test('paging: the page\'s own size, --page for one page, --all for every page (the total is the platform\'s), repeated ids across pages are reported', async () => {
    const tasks = ['T1', 'T2', 'T3', 'T4', 'T5'].map((id) => task(id));
    const all = await runDownload({ all: true, 'page-size': '2' }, { tasks });
    assert.deepEqual(all.h.seen.map((x) => x.search), ['?page_no=1&page_size=2&type=2&module_name=ark_data_center', '?page_no=2&page_size=2&type=2&module_name=ark_data_center', '?page_no=3&page_size=2&type=2&module_name=ark_data_center']);
    assert.deepEqual([all.r.read, all.r.pages, all.r.complete, all.r.total, all.r.records.map((x) => x.id)], [5, 3, true, 5, ['T1', 'T2', 'T3', 'T4', 'T5']]);
    const one = await runDownload({ page: '2', 'page-size': '2' }, { tasks });
    assert.deepEqual([one.h.seen.length, one.h.seen[0].search, one.r.read, one.r.complete, one.r.records.map((x) => x.id)], [1, '?page_no=2&page_size=2&type=2&module_name=ark_data_center', 2, false, ['T3', 'T4']]);
    assert.ok(one.h.notes.some((n) => /^\[INCOMPLETE\] download-records: /.test(n)));
    const same = await assert.rejects(() => runDownload({ all: true, 'page-size': '2' }, { tasks, repeatPage: true }), (e) => mismatch(e) && /opens with the same first row as page 1/.test(e.message));
    void same;
    const off = await runDownload({ all: true, 'page-size': '2' }, { tasks, totalOff: 1 });
    assert.equal(off.r.complete, false, 'a total that says more rows than were there is not complete');
    for (const bad of [{ page: '0' }, { page: 'x' }, { 'page-size': '101' }, { 'page-size': '0' }, { page: '2', all: true }, { page: '2', pages: '2' }]) {
        const h = harness(downloads());
        await assert.rejects(() => downloadCmd.run(bad, h.ctx), usage, JSON.stringify(bad));
        assert.equal(h.seen.length, 0);
    }
});

test('the query the page builds and the row projection are pure: the fresh-link rule is the page\'s (a file, status 3, under one hour)', () => {
    assert.deepEqual(downloadQuery({ page: 3, pageSize: 50 }), { page_no: 3, page_size: 50, type: 2, module_name: 'ark_data_center' });
    assert.deepEqual(Object.keys(downloadQuery()), ['page_no', 'page_size', 'type', 'module_name']);
    const at = (minutes, over = {}) => taskRow(task('T', { createTime: sec('2026-09-29T08:00:00Z') - minutes * 60, ...over }), { now: NOW }).row.linkFresh;
    assert.deepEqual([at(59), at(61), at(0), at(30, { status: 4 }), at(30, { result: {} }), at(30, { result: { fileUrl: '' } })], [true, false, true, false, false, false]);
});

// ════════ 指标注释 ════════

const METRICS = [
    { metricId: 14, title: '商品访客数', modules: [{ moduleFirst: '商品数据', moduleSecond: '' }, { moduleFirst: '流量数据', moduleSecond: '' }], explainText: '统计时间内，点击店铺商品的去重人数', online: true, systemPlatform: 'ark', helpfulCollect: true },
    { metricId: 20, title: '支付金额', modules: [{ moduleFirst: '交易数据', moduleSecond: '成交分析' }, { moduleFirst: '数据总览', moduleSecond: '' }], explainText: '统计时间（订单支付时间）内，支付订单的总金额，未剔除成功退款金额', online: true, systemPlatform: 'ark', helpfulCollect: false },
    { metricId: 37, title: '支付订单数', modules: [{ moduleFirst: '交易数据', moduleSecond: '成交分析' }], explainText: '统计时间内，支付订单的总数', online: true, systemPlatform: 'ark', helpfulCollect: false },
    { metricId: 1381, title: '退款商品数(退款时间)', modules: [{ moduleFirst: '交易数据', moduleSecond: '退款分析' }], explainText: '统计时间内，退款成功的商品数（去重）', online: true, systemPlatform: 'ark', helpfulCollect: false },
    { metricId: 1774, title: '退款金额(支付时间)', modules: [{ moduleFirst: '交易数据', moduleSecond: '退款分析' }], explainText: '该指标每日更新到前一日24:00，最长追踪90天', online: true, systemPlatform: 'ark', helpfulCollect: false },
];
const MODULES = [{ key: '数据总览', name: '数据总览', childModules: [] }, { key: '交易数据', name: '交易数据', childModules: [{ key: '成交分析', name: '成交分析' }, { key: '退款分析', name: '退款分析' }] }, { key: '商品数据', name: '商品数据', childModules: [] }, { key: '流量数据', name: '流量数据', childModules: [] }];

/** The three dictionary endpoints. cfg: fuzzy (the search also answers entries whose title lacks the text), extraId / twice (a batch answer with an id that was not asked, or one twice), noExplain, noCount. */
function dictionary(cfg = {}) {
    const all = cfg.metrics ?? METRICS;
    return (r) => {
        if (r.method !== 'GET') throw new Error(`unexpected request ${r.method} ${r.path}`);
        const q = new URLSearchParams(r.search);
        if (r.path === 'business_data/metric_dictionary/datamodules') return ok({ modules: cfg.modules ?? MODULES });
        if (r.path === 'business_data/metric_dictionary/search') {
            const f = JSON.parse(q.get('metricDictionary'));
            if (f.online !== true) return { code: -1, success: false, msg: 'online must be true' };
            let rows = all.filter((m) => cfg.fuzzy || m.title.includes(f.title));
            if (cfg.fuzzy && f.title) rows = all.filter((m) => m.title.includes(f.title) || m.explainText.includes(f.title));
            for (const mod of f.modules) rows = rows.filter((m) => m.modules.some((x) => x.moduleFirst === mod.moduleFirst && (mod.moduleSecond === '' || x.moduleSecond === mod.moduleSecond)));
            const page = Number(q.get('page'));
            const size = Number(q.get('size'));
            const data = { count: rows.length, metrics: rows.slice((page - 1) * size, page * size).map((m) => (cfg.noExplain ? { ...m, explainText: undefined } : m)) };
            if (cfg.noCount) delete data.count;
            return ok(data);
        }
        if (r.path === 'business_data/metric_dictionary/batchsearch') {
            const ids = JSON.parse(q.get('ids'));
            let rows = all.filter((m) => ids.includes(m.metricId));
            if (cfg.extraId) rows = [...rows, METRICS[0]];
            if (cfg.twice) rows = [...rows, ...rows.slice(0, 1)];
            return ok({ metrics: rows });
        }
        throw new Error(`unexpected request ${r.method} ${r.path}`);
    };
}
const runNotes = async (opts, cfg) => { const h = harness(dictionary(cfg), { now: NOW }); const out = await notesCmd.run(opts, h.ctx); return { out, h, r: out.result }; };
const refusedNotes = async (opts, check = usage) => { const h = harness(dictionary()); await assert.rejects(() => notesCmd.run(opts, h.ctx), check, JSON.stringify(opts)); assert.equal(h.seen.length, 0, `${JSON.stringify(opts)} sent something`); };

test('the module tree: GET datamodules, each module with its sub-modules', async () => {
    const { h, r } = await runNotes({ modules: true }, {});
    assert.deepEqual(h.seen.map((x) => `${x.method} ${x.path}${x.search}`), ['GET business_data/metric_dictionary/datamodules']);
    assert.deepEqual(r.modules.find((m) => m.module === '交易数据'), { module: '交易数据', subModules: ['成交分析', '退款分析'] });
    assert.equal(r.total, 4);
});

test('a search is asked as the page asks: metricDictionary is the JSON {title, modules, online: true} in that key order, then page and size — and reports the platform\'s count', async () => {
    const { h, r } = await runNotes({}, {});
    assert.equal(h.seen[0].search, `?metricDictionary=${encodeURIComponent('{"title":"","modules":[],"online":true}')}&page=1&size=10`);
    assert.deepEqual([r.count, r.read, r.complete, r.notes.length], [5, 5, true, 5]);
    assert.deepEqual(Object.keys(r.notes[0]), ['metricId', 'title', 'modules', 'explainText', 'online', 'platform']);
    assert.deepEqual(r.notes[1].modules, ['交易数据/成交分析', '数据总览'], 'a sub-module is shown as module/sub-module');
    assert.match(r.notes[1].explainText, /未剔除成功退款金额/, 'the platform\'s own words, as written');
    assert.equal('helpfulCollect' in r.notes[0], false, 'the signed-in user\'s own mark is not in the default output');
    assert.equal((await runNotes({ full: true }, {})).r.notes[0].helpfulCollect, true);
    assert.equal(r.filtersChecked.length, 0);
});

test('--title is checked on the rows: the platform matched every returned title; a fuzzy platform that also matches the definition leaves rows the title check cannot vouch for', async () => {
    const { h, r } = await runNotes({ title: '支付' }, {});
    assert.equal(h.seen[0].search, `?metricDictionary=${encodeURIComponent('{"title":"支付","modules":[],"online":true}')}&page=1&size=10`);
    assert.deepEqual(r.notes.map((n) => n.metricId), [20, 37, 1774], '退款金额(支付时间) has 支付 in its title too');
    assert.deepEqual([r.filtersChecked[0].filter, r.filtersChecked[0].verdict, r.filtersChecked[0].rows_checked], ['title', 'verified', 3]);
    const fuzzy = await runNotes({ title: '去重' }, { fuzzy: true });
    assert.deepEqual(fuzzy.r.notes.map((n) => n.metricId), [14, 1381], 'matched on the definition, not the title');
    assert.deepEqual([fuzzy.r.filtersChecked[0].verdict, fuzzy.r.filtersChecked[0].rows_checked, fuzzy.r.filtersChecked[0].rows_unverifiable], ['unverified', 0, 2]);
    assert.match(fuzzy.r.filtersChecked[0].unverifiable[0].detail, /may also match its definition/);
    const none = await runNotes({ title: '不存在' }, {});
    assert.deepEqual([none.r.count, none.r.notes, none.r.filtersChecked[0].verdict], [0, [], 'unverified']);
});

test('--module is checked against the module tree first — an unknown one is refused after that one request — then sent as {moduleFirst, moduleSecond}, and checked on the rows', async () => {
    const sub = await runNotes({ module: '交易数据/退款分析' }, {});
    assert.deepEqual(sub.h.seen.map((x) => x.path), ['business_data/metric_dictionary/datamodules', 'business_data/metric_dictionary/search']);
    assert.equal(sub.h.seen[1].search, `?metricDictionary=${encodeURIComponent('{"title":"","modules":[{"moduleFirst":"交易数据","moduleSecond":"退款分析"}],"online":true}')}&page=1&size=10`);
    assert.deepEqual(sub.r.notes.map((n) => n.metricId), [1381, 1774]);
    assert.deepEqual([sub.r.filtersChecked[0].filter, sub.r.filtersChecked[0].verdict, sub.r.filtersChecked[0].rows_checked], ['module', 'verified', 2]);
    const first = await runNotes({ module: '交易数据' }, {});
    assert.deepEqual(first.r.notes.map((n) => n.metricId), [20, 37, 1381, 1774], 'a first-level module takes its sub-modules with it');
    assert.equal(first.r.filtersChecked[0].verdict, 'verified');
    const h = harness(dictionary());
    await assert.rejects(() => notesCmd.run({ module: '交易数据/不存在' }, h.ctx), (e) => usage(e) && /no such module/.test(e.message));
    await assert.rejects(() => notesCmd.run({ module: '不存在' }, h.ctx), usage);
    assert.deepEqual(h.seen.map((x) => x.path), ['business_data/metric_dictionary/datamodules', 'business_data/metric_dictionary/datamodules'], 'only the tree was read');
});

test('paging: --all reads every page by the platform\'s count, --page one; the count is the platform\'s and a listing that lost it is refused', async () => {
    const all = await runNotes({ all: true, 'page-size': '2' }, {});
    assert.deepEqual(all.h.seen.map((x) => new URLSearchParams(x.search).get('page')), ['1', '2', '3']);
    assert.deepEqual([all.r.read, all.r.count, all.r.complete, all.r.pages], [5, 5, true, 3]);
    const one = await runNotes({ page: '2', 'page-size': '2' }, {});
    assert.deepEqual([one.r.notes.map((n) => n.metricId), one.r.complete], [[37, 1381], false]);
    await assert.rejects(() => runNotes({}, { noCount: true }), (e) => mismatch(e) && /no numeric "count"/.test(e.message));
    await assert.rejects(() => runNotes({}, { noExplain: true }), (e) => mismatch(e) && /no explainText/.test(e.message));
});

test('--id asks batchsearch with ids=[…] as a JSON list, reports the ids the platform has no entry for, and refuses an answer with an id that was not asked, or one twice', async () => {
    const { h, r } = await runNotes({ id: '20,37,999999' }, {});
    assert.equal(h.seen[0].search, `?ids=${encodeURIComponent('[20,37,999999]')}`);
    assert.deepEqual([r.asked, r.found, r.missing, r.notes.map((n) => n.metricId)], [[20, 37, 999999], 2, [999999], [20, 37]]);
    await assert.rejects(() => runNotes({ id: '20' }, { extraId: true }), (e) => mismatch(e) && /returned metric 14, which was not asked for/.test(e.message));
    await assert.rejects(() => runNotes({ id: '20,37' }, { twice: true }), (e) => mismatch(e) && /twice/.test(e.message));
    assert.deepEqual((await runNotes({ id: '20,20,20' }, {})).r.asked, [20], 'an id asked for twice is asked once');
});

test('--metric links a block column\'s key to the ids the page code declares for it — with the declaration counts, most declared first — and does not decide which one is the block\'s', async () => {
    const ref = metricReference();
    const expected = Object.entries(ref.metrics.payGmv.metricIds).map(([id, n]) => [Number(id), n]).filter(([id]) => id !== 0).sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, BATCH_SIZE).map(([id]) => id);
    const metrics = expected.map((id) => ({ ...METRICS[1], metricId: id, title: `T${id}` }));
    const { h, r } = await runNotes({ metric: ['payGmv,noSuchKeyAnywhere'] }, { metrics });
    assert.equal(h.seen.length, 1, 'the unknown key needs no request');
    assert.equal(h.seen[0].search, `?ids=${encodeURIComponent(JSON.stringify(expected))}`);
    const [pay, none] = r.keys;
    assert.equal(pay.declared.ids[0].metricId, 20, 'the id the pages declare most for payGmv');
    assert.ok(pay.declared.ids[0].declarations > pay.declared.ids[1].declarations);
    assert.ok(pay.declared.ids.length >= 4, 'payGmv is declared with several ids across the pages');
    assert.deepEqual(pay.declared.names[0].name, '支付金额');
    assert.equal(pay.notes.length, expected.length);
    assert.deepEqual([none.key, none.declared, none.notes], ['noSuchKeyAnywhere', null, []]);
    assert.match(none.note, /no page of the 数据中心 frontend declares this key/);
    assert.equal(declaredIds('noSuchKeyAnywhere'), null);
    assert.deepEqual(declaredIds('refundItemNum').ids, [{ metricId: 1381, declarations: 1 }]);
    assert.ok(ref.metrics.cardPayGmv.metricIds['0'] > 0, 'the page code has "no id" (0) beside cardPayGmv');
    assert.equal(declaredIds('cardPayGmv').ids.some((x) => x.metricId === 0), false, 'id 0 is the page code\'s "no id", not a metric');
});

test('a bad request is refused before anything is sent: two modes at once, --title with --id, paging with --modules, an empty title, ids that are not numbers, too many ids', async () => {
    for (const opts of [{ modules: true, id: '1' }, { id: '1', metric: ['x'] }, { title: 'a', id: '1' }, { module: 'a', metric: ['x'] }, { modules: true, page: '1' }, { id: '1', all: true }, { title: '  ' }, { id: 'a,b' }, { id: '' },
        { id: '1,2,3,4,5,6,7,8,9,10,11' }, { module: '/x' }, { module: 'a/b/c' }, { page: '1', all: true }, { page: '0' }, { 'page-size': '101' }]) await refusedNotes(opts);
    assert.deepEqual(parseIds('20, 37,20'), [20, 37]);
    assert.deepEqual(parseModule('交易数据/成交分析'), { moduleFirst: '交易数据', moduleSecond: '成交分析' });
    assert.deepEqual(parseModule('交易数据'), { moduleFirst: '交易数据', moduleSecond: '' });
    assert.equal(parseModule(undefined), null);
    assert.throws(() => batchQuery([]), usage);
    assert.throws(() => batchQuery([1.5]), usage);
    assert.throws(() => batchQuery(Array.from({ length: 11 }, (_, i) => i)), usage);
    assert.deepEqual(batchQuery([20, 37]), { ids: '[20,37]' });
    assert.deepEqual(searchQuery({ title: 'x', module: { moduleFirst: 'a', moduleSecond: '' }, page: 2, size: 5 }), { metricDictionary: '{"title":"x","modules":[{"moduleFirst":"a","moduleSecond":""}],"online":true}', page: 2, size: 5 });
});

test('the dictionary\'s answers are checked: an entry without its id, title, definition or modules, a module without its name, a tree without modules — refused, not passed on half-read', () => {
    assert.equal(metricEntry(METRICS[0]).title, '商品访客数');
    for (const bad of [null, { ...METRICS[0], metricId: '14' }, { ...METRICS[0], title: undefined }, { ...METRICS[0], explainText: null }, { ...METRICS[0], modules: 'x' }, { ...METRICS[0], modules: [{ moduleFirst: 'a' }] }]) assert.throws(() => metricEntry(bad), mismatch, JSON.stringify(bad));
    assert.throws(() => searchPage({ count: 1 }), mismatch);
    assert.throws(() => searchPage({ count: 1.5, metrics: [] }), mismatch);
    assert.throws(() => batchPage({}, [1]), mismatch);
    assert.throws(() => moduleTree({}), mismatch);
    assert.throws(() => moduleTree({ modules: [{ key: 'x' }] }), mismatch);
    assert.throws(() => moduleTree({ modules: [{ name: 'a', childModules: [{ key: 'x' }] }] }), mismatch);
    const tree = moduleTree({ modules: MODULES });
    assert.deepEqual([moduleInTree(tree, { moduleFirst: '交易数据', moduleSecond: '' }), moduleInTree(tree, { moduleFirst: '交易数据', moduleSecond: '成交分析' }), moduleInTree(tree, { moduleFirst: '交易数据', moduleSecond: 'x' }), moduleInTree(tree, { moduleFirst: 'x', moduleSecond: '' })], [true, true, false, false]);
});

// ════════ the CLI ════════

test('through the CLI: both commands are listed, say they are read only, and a bad request exits 2 without the browser', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['download-records', '--page', '0'], ['metric-notes', '--id', 'x'], ['metric-notes', '--modules', '--title', 'x'], ['download-records', '--bogus']]) {
            const r = await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint });
            assert.equal(r.code, 2, argv.join(' '));
        }
        assert.equal(chrome.count(), 0);
        const help = await cli(['--help'], {});
        assert.match(help.stdout, /download-records +数据中心 下载中心/);
        assert.match(help.stdout, /metric-notes +数据中心 指标注释/);
        const d = await cli(['download-records', '--help'], {});
        assert.match(d.stdout, /read only/);
        assert.match(d.stdout, /Nothing is created: no report, no export task/);
        const m = await cli(['metric-notes', '--help'], {});
        assert.match(m.stdout, /read only/);
        assert.match(m.stdout, /explainText/);
    } finally { await chrome.close(); }
});
