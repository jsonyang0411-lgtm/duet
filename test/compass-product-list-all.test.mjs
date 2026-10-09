// `compass product-list`: reading every page, the windows, the page's filters and sorts, the category tree and the thresholds pre-read.
// The platform is a stand-in. Every id, name and figure below is made up; the request forms are the page code's (evidence B, see the
// command's header), the answer shapes the 2026-09-28 captures' (page 1 of the list, the category tree's structure, the thresholds).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as productList from '../src/commands/compass/product-list.mjs';
import {
    CEILING_PAGES, DEFAULT_FILTERS, INDEXES, categoryTreeOf, filtersOf, help, incompleteReasons, pagingOf, productListQuery, sortableColumns,
    sortedColumns, thresholdFieldsSent, windowOf,
} from '../src/commands/compass/product-list.mjs';
import { last7Days } from '../src/commands/compass/market-common.mjs';
import { beijingDate } from '../src/read.mjs';
import { run as runHttp, fakeFetch, sessionAt } from './http-helpers.mjs';
import { configAnswer, withRange } from './compass-product-list-fixtures.mjs';

const COMMANDS = { compass: { 'product-list': productList } };
// 2026-09-29 10:00 Beijing time: yesterday is 2026-09-28.
const NOW = () => Date.parse('2026-09-29T10:00:00+08:00');
const LIST = '/compass_api/shop/product/product/product_list';
const RANGE = '/compass_api/config_center/data_range_v2';
const TREE = '/compass_api/shop/product/category_overview/product_category';
const THRESHOLDS = '/compass_api/shop/product_card/common/get_abnormal_threshold';
const BASE = ['compass', 'product-list'];

// ---- fixtures ------------------------------------------------------------------------------------------------------------------

const nested = (name, iv) => ({ [name]: { [`${name}_index_values`]: { cell_type: 2, children: [], index_values: iv } } });
const text = (s) => ({ cell_type: 1, children: [], value: { unit: 1, value_str: s } });
const pid = (n) => `31000000000${String(n).padStart(8, '0')}`;

function row(n, id = pid(n)) {
    const cells = {};
    INDEXES.forEach((name, i) => Object.assign(cells, nested(name, { value: { unit: i < 4 ? 3 : 5, value: 100 * n + i }, extra_value: {} })));
    return {
        cell_info: {
            ...cells,
            product_info: { product_id_value: text(id), product_name_value: text(`测试商品${n}`), is_tracked_value: text(''), abnormal_status_value: text('') },
            fluctuation_analysis: { fluctuation_analysis_index_values: { cell_type: 1, children: [], index_values: { value: { unit: 1, value_str: '' } } } },
        },
        extra: {},
    };
}

const meta = (marks = { pay_amt_exclude_refund: -1 }) => [
    { index_name: 'product_info', index_display: '商品信息', children: [] },
    ...INDEXES.map((m) => ({ index_name: m, index_display: m, children: [], sorted: marks[m] ?? 0 })),
];

const answer = (rows, total, page, size, extra = {}) => ({ st: 0, msg: '', data: rows, meta: meta(), page_result: { page_no: page, page_size: size, total }, ...extra });

/** Rows first..last of the platform's list (1-based, inclusive), clipped to the total. */
const slice = (from, to, total) => {
    const out = [];
    for (let n = from; n <= Math.min(to, total); n += 1) out.push(row(n));
    return out;
};

const TREE_ANSWER = {
    st: 0, msg: '',
    data: {
        tree: {
            category_id: -1, category_name: '根',
            children: [
                { category_id: 0, category_name: '全部' },
                {
                    category_id: 100, category_name: '测试一级',
                    children: [
                        { category_id: 0, category_name: '全部' },
                        { category_id: 110, category_name: '测试二级', children: [{ category_id: 111, category_name: '测试三级' }] },
                    ],
                },
            ],
        },
    },
};

// Every one of the six values differs from the captured ones (false / 0), so a field sent from CAPTURED_THRESHOLDS instead of this answer shows.
const THRESHOLD_ANSWER = {
    st: 0, msg: '',
    data: {
        use_customize: true, abnormal_threshold_1d: 12.5, abnormal_threshold_7d: 30,
        use_customize_product_show: true, abnormal_threshold_product_show_1d: 7.5, abnormal_threshold_product_show_7d: 20,
    },
};
const CAPTURED = { pay: { customized: false, oneDay: 0, sevenDays: 0 }, flow: { customized: false, oneDay: 0, sevenDays: 0 } };
// The list request's query keys in the capture's order (evshape, compass/product-list.json, both list requests; the signing params after them).
const CAPTURED_KEYS = ['date_type', 'begin_date', 'end_date', 'is_activity', 'activity_id', 'key_word', 'index_selected', 'sale_type', 'content_type', 'cate_ids',
    'cate_ids_original', 'product_tab', 'only_abnormal', 'only_drop_gmv', 'only_drop_product_show', 'use_customize_gmv', 'use_customize_product_show',
    'abnormal_threshold_gmv', 'abnormal_threshold_product_show', 'new_version', 'page_no', 'page_size'];

/**
 * A recording platform for the four endpoints. `list(page, size, query, n)` answers the list (default: a list of `total` rows paged as asked),
 * `tree` / `thresholds` the other two, `config` the date configuration every run reads first (default: the last day with data is the day before NOW).
 * `sent` holds every request; `box` counts transports made and closed.
 */
function platform({ total = 25, list = null, tree = TREE_ANSWER, thresholds = THRESHOLD_ANSWER, config = configAnswer() } = {}) {
    const sent = [];
    const box = { made: 0, closed: 0 };
    const handle = (req) => {
        const url = new URL(req.url);
        const q = Object.fromEntries(url.searchParams);
        if (url.pathname === RANGE) return config;
        if (url.pathname === TREE) return tree;
        if (url.pathname === THRESHOLDS) return thresholds;
        if (url.pathname !== LIST) throw new Error(`unexpected path ${url.pathname}`);
        const page = Number(q.page_no);
        const size = Number(q.page_size);
        if (list) return list(page, size, q, sent.length);
        return answer(slice((page - 1) * size + 1, page * size, total), total, page, size);
    };
    return {
        sent, box,
        lists: () => sent.filter((r) => new URL(r.url).pathname === LIST),
        make: () => {
            box.made += 1;
            return {
                async request(req) {
                    sent.push(req);
                    const out = handle(req);
                    return { sent: true, status: 200, text: typeof out === 'string' ? out : JSON.stringify(out), responseURL: req.url, signing: {} };
                },
                async evaluate() { return {}; },
                close() { box.closed += 1; },
            };
        },
    };
}

/** One run through the real dispatch; checks that every transport opened is closed and that a usage error opened none. */
async function run(argv, fake, { now = NOW } = {}) {
    const out = [];
    const err = [];
    const before = fake?.box.made ?? 0;
    const code = await main(argv, {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: fake?.make, commands: COMMANDS, now,
    });
    if (fake) {
        assert.equal(fake.box.closed, fake.box.made, `every transport is closed again (${argv.join(' ')})`);
        if (code === 2) assert.equal(fake.box.made, before, `a usage error opens no transport (${argv.join(' ')})`);
    }
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}

const q = (req) => Object.fromEntries(new URL(req.url).searchParams);
const reasons = (res) => (res.incomplete ?? []).map((r) => r.reason);
const SIX = ['only_drop_gmv', 'only_drop_product_show', 'use_customize_gmv', 'use_customize_product_show', 'abnormal_threshold_gmv', 'abnormal_threshold_product_show'];

// ---- reading every page -------------------------------------------------------------------------------------------------------------

test('--all reads every page until the total: 25 rows in three requests of 10, each page in page 1\'s form, complete, no note', async () => {
    const p = platform({ total: 25 });
    const r = await run([...BASE, '--all'], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.lists().map((x) => q(x).page_no), ['1', '2', '3']);
    assert.ok(p.lists().every((x) => q(x).page_size === '10'), 'the page\'s own 10 a page');
    const first = q(p.lists()[0]);
    for (const later of p.lists().slice(1)) assert.deepEqual({ ...q(later), page_no: '1' }, first, 'a later page differs in page_no only');
    assert.equal(first.sort_field, undefined, 'no sort field unless asked');
    const res = r.json();
    assert.equal(res.total, 25);
    assert.equal(res.returned, 25);
    assert.equal(res.pages, 3);
    assert.equal(res.complete, true);
    assert.equal(res.incomplete, undefined);
    assert.equal(new Set(res.rows.map((x) => x.productId)).size, 25);
    assert.equal(r.err, '', 'a complete read says nothing on stderr');
});

test('--max-pages 0 is --all; a total that is a whole number of pages ends without an extra request; an empty list is one request', async () => {
    const a = platform({ total: 30 });
    const r = await run([...BASE, '--max-pages', '0'], a);
    assert.equal(r.code, 0, r.err);
    assert.equal(a.lists().length, 3);
    assert.equal(r.json().complete, true);
    const both = platform({ total: 30 });
    assert.equal((await run([...BASE, '--all', '--max-pages', '0'], both)).code, 0, 'the same thing said twice');
    const none = platform({ total: 0 });
    const e = await run([...BASE, '--all'], none);
    assert.equal(e.code, 0, e.err);
    assert.equal(none.lists().length, 1);
    assert.deepEqual([e.json().total, e.json().returned, e.json().complete], [0, 0, true]);
});

test('the default is page 1 only: complete false with the reason, and a note that --all reads every page', async () => {
    const p = platform({ total: 702 });
    const r = await run(BASE, p);
    assert.equal(r.code, 0, r.err);
    assert.equal(p.lists().length, 1);
    const res = r.json();
    assert.deepEqual([res.returned, res.total, res.complete], [10, 702, false]);
    assert.deepEqual(res.incomplete, [{ reason: 'page-cap', pages: 1, cap: 'default', message: 'only page 1 was read (the default); --all reads every page' }]);
    assert.match(r.err, /\[INCOMPLETE\] 商品列表: 10 of 702 rows — only page 1 was read \(the default\); --all reads every page/);
    const two = platform({ total: 702 });
    const m = await run([...BASE, '--max-pages', '2'], two);
    assert.deepEqual(m.json().incomplete.map((x) => [x.reason, x.cap, x.pages]), [['page-cap', 'max-pages', 2]]);
    assert.match(m.err, /only the first 2 pages were read \(--max-pages\)/);
});

test('a short page before the total makes the read incomplete (the read goes on); the pages after it are judged by their own page number', async () => {
    const p = platform({
        list: (page, size) => {
            if (page === 1) return answer(slice(1, 10, 25), 25, page, size);
            if (page === 2) return answer(slice(11, 17, 25), 25, page, size); // 7 of the 10 due
            if (page === 3) return answer(slice(21, 25, 25), 25, page, size); // rows 21-25: all that page 3 of 25 rows holds
            return answer([], 25, page, size); // page 4 is past the last page of 25 rows
        },
    });
    const r = await run([...BASE, '--all'], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(p.lists().length, 4, 'the rows had not reached the total, so page 4 was asked for; its empty answer ends the read');
    const res = r.json();
    assert.equal(res.returned, 22);
    assert.equal(res.complete, false);
    assert.deepEqual(res.incomplete.map((x) => [x.reason, x.page, x.rows, x.due]), [['short-page', 2, 7, 10]],
        'page 3 holds rows 21-25 and page 4 none (page_no / page_size): neither is short, whatever page 2 lacked');
    assert.match(r.err, /\[INCOMPLETE\] 商品列表: 22 of 25 rows — page 2 carried 7 rows where its total said 10 were due\n/);
    assert.doesNotMatch(r.err, /page [34] carried/);
});

test('a short page is incomplete even when the rows later add up to the total; a short LAST page is not short', async () => {
    const p = platform({
        list: (page, size) => {
            if (page === 1) return answer(slice(1, 10, 25), 25, page, size);
            if (page === 2) return answer(slice(11, 17, 25), 25, page, size); // 7, then page 3 carries 8: 25 in all
            return answer(slice(18, 25, 25), 25, page, size);
        },
    });
    const r = await run([...BASE, '--all'], p);
    assert.equal(r.json().returned, 25);
    assert.equal(r.json().complete, false, 'the count matching is luck, not a complete read');
    assert.deepEqual(reasons(r.json()), ['short-page']);
    const fine = platform({ total: 23 });
    const f = await run([...BASE, '--all'], fine);
    assert.deepEqual([f.json().returned, f.json().complete], [23, true], '3 rows on the last page are what its total said');
});

test('an empty page before the total ends the read incomplete', async () => {
    const p = platform({ list: (page, size) => answer(page === 1 ? slice(1, 10, 99) : [], 99, page, size) });
    // one request after another: --all asks for 4 in flight by default (compass-product-list-concurrency.test.mjs reads this same list that way), and then pages 3 to 5 are asked before page 2 has answered
    const r = await run([...BASE, '--all', '--concurrency', '1'], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(p.lists().length, 2);
    assert.deepEqual([r.json().returned, r.json().complete], [10, false]);
    assert.deepEqual(r.json().incomplete.map((x) => [x.reason, x.page, x.due]), [['empty-page', 2, 10]]);
});

test('a total that changes between pages makes the read incomplete even when the rows match the last total', async () => {
    const p = platform({ list: (page, size) => (page === 1 ? answer(slice(1, 10, 25), 25, page, size) : answer(slice((page - 1) * size + 1, page * size, 24), 24, page, size)) });
    const r = await run([...BASE, '--all'], p);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual([res.returned, res.total], [24, 24]);
    assert.equal(res.complete, false);
    assert.deepEqual(res.incomplete.map((x) => x.reason), ['total-changed']);
    assert.deepEqual(res.incomplete[0].totals, [{ page: 1, total: 25 }, { page: 2, total: 24 }, { page: 3, total: 24 }]);
    assert.match(r.err, /total changed while the pages were read \(page 1: 25, page 2: 24, page 3: 24\)/);
});

test('a product id on two pages makes the read incomplete and names the id; a repeated first row ends the run', async () => {
    const p = platform({
        list: (page, size) => {
            if (page === 1) return answer(slice(1, 10, 20), 20, page, size);
            return answer([row(99, pid(5)), ...slice(12, 20, 20)], 20, page, size); // product 5 again, product 11 never
        },
    });
    const r = await run([...BASE, '--all'], p);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.complete, false);
    assert.deepEqual(res.duplicateIds, [pid(5)]);
    assert.deepEqual(res.incomplete.map((x) => [x.reason, x.ids]), [['duplicate-ids', [pid(5)]]]);
    const same = platform({ list: (page, size) => answer(slice(1, 10, 30), 30, page, size) });
    const s = await run([...BASE, '--all'], same);
    assert.equal(s.code, 1);
    assert.match(s.err, /SCHEMA_MISMATCH.*same first row as page 1/);
    assert.equal(s.out, '');
});

test('more rows than the page size, or than the total, is not a complete read', async () => {
    const over = platform({ list: (page, size) => answer(slice(1, 12, 12), 12, page, size) });
    const r = await run([...BASE, '--all'], over);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([r.json().returned, r.json().complete], [12, false]);
    assert.deepEqual(r.json().incomplete.map((x) => [x.reason, x.rows, x.pageSize]), [['page-overfull', 12, 10]]);
    const exceeded = platform({ list: (page, size) => answer(slice(1, 3, 3), 2, page, size) });
    const e = await run([...BASE, '--all'], exceeded);
    assert.equal(e.json().complete, false);
    assert.deepEqual(reasons(e.json()), ['total-exceeded']);
    assert.deepEqual(e.json().totalExceeded, { reported: 2, returned: 3 });
});

test(`the ceiling: --all stops after ${CEILING_PAGES} pages with a reason that says how to read the rest`, async () => {
    const p = platform({ total: 9000 });
    const r = await run([...BASE, '--all'], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(p.lists().length, CEILING_PAGES);
    const res = r.json();
    assert.deepEqual([res.returned, res.total, res.complete], [CEILING_PAGES * 10, 9000, false]);
    assert.deepEqual(res.incomplete.map((x) => [x.reason, x.pages, x.ceiling]), [['ceiling', CEILING_PAGES, CEILING_PAGES]]);
    assert.match(r.err, new RegExp(`stopped at the ceiling of ${CEILING_PAGES} pages a run reads; narrow the list`));
    const atIt = platform({ total: CEILING_PAGES * 10 });
    const a = await run([...BASE, '--all'], atIt);
    assert.equal(a.json().complete, true, 'a list exactly as long as the ceiling is read whole');
});

test('--limit: as many pages as it needs, the reason says so; usage errors of the paging options send nothing', async () => {
    const p = platform({ total: 702 });
    const r = await run([...BASE, '--all', '--limit', '15'], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(p.lists().length, 2);
    assert.equal(r.json().returned, 15);
    assert.deepEqual(r.json().incomplete.map((x) => [x.reason, x.limit]), [['limit', 15]]);
    const small = platform({ total: 5 });
    const s = await run([...BASE, '--limit', '3'], small);
    assert.deepEqual([s.json().returned, s.json().complete, reasons(s.json())], [3, false, ['limit']]);
    const enough = platform({ total: 5 });
    assert.equal((await run([...BASE, '--limit', '9'], enough)).json().complete, true, 'a limit above the total cuts nothing');
    const none = platform({ list: () => { throw new Error('must not send'); } });
    for (const argv of [['--max-pages', 'x'], ['--max-pages', '-1'], ['--max-pages', String(CEILING_PAGES + 1)], ['--all', '--max-pages', '3'],
        ['--page-size', '11'], ['--limit', '0'], ['--all=maybe']]) {
        const u = await run([...BASE, ...argv], none);
        assert.equal(u.code, 2, argv.join(' '));
    }
    assert.equal(none.sent.length, 0);
});

test('--limit of a whole number of pages is still the reason (no row was cut), and --limit bounds the pages under --max-pages too', async () => {
    const p = platform({ total: 702 });
    const r = await run([...BASE, '--limit', '20'], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(p.lists().length, 2);
    assert.equal(r.json().returned, 20);
    assert.deepEqual(r.json().incomplete.map((x) => [x.reason, x.limit]), [['limit', 20]], 'two full pages, nothing cut: --limit is still what stopped the read');
    assert.match(r.err, /--limit 20 stopped the read/);
    assert.doesNotMatch(r.err, /--max-pages|page-cap/);
    const both = platform({ total: 702 });
    const b = await run([...BASE, '--max-pages', '9', '--limit', '15'], both);
    assert.equal(b.code, 0, b.err);
    assert.equal(both.lists().length, 2, 'two pages hold the 15 rows: no third request, although --max-pages allowed 9');
    assert.equal(b.json().returned, 15);
    assert.deepEqual(b.json().incomplete.map((x) => [x.reason, x.limit]), [['limit', 15]]);
});

test('pagingOf: what bounds the read', () => {
    const at = (opts) => { const x = pagingOf(opts); return [x.maxPages, x.cap, x.pageSize, x.limit]; };
    assert.deepEqual(at({}), [1, 'default', 10, null]);
    assert.deepEqual(at({ all: true }), [CEILING_PAGES, 'ceiling', 10, null]);
    assert.deepEqual(at({ 'max-pages': '0' }), [CEILING_PAGES, 'ceiling', 10, null]);
    assert.deepEqual(at({ 'max-pages': '7' }), [7, 'max-pages', 10, null]);
    assert.deepEqual(at({ 'max-pages': String(CEILING_PAGES) }), [CEILING_PAGES, 'max-pages', 10, null]);
    assert.deepEqual(at({ limit: '25' }), [3, 'limit', 10, 25]);
    assert.deepEqual(at({ limit: '30' }), [3, 'limit', 10, 30]);
    assert.deepEqual(at({ limit: String(CEILING_PAGES * 10 + 1) }), [CEILING_PAGES, 'ceiling', 10, CEILING_PAGES * 10 + 1]);
    assert.deepEqual(at({ 'max-pages': '2', limit: '100' }), [2, 'max-pages', 10, 100]);
    assert.deepEqual(at({ 'max-pages': '9', limit: '15' }), [2, 'limit', 10, 15], 'the limit needs 2 pages: fewer than --max-pages allows');
    assert.deepEqual(at({ 'page-size': '5', limit: '12' }), [3, 'limit', 5, 12]);
    assert.deepEqual(at({ all: true, limit: '15' }), [2, 'limit', 10, 15]);
});

test('incompleteReasons: due rows by each page\'s own total; the cap only when the read had not reached the total', () => {
    const paging = { pageSize: 10, limit: null, maxPages: 3, cap: 'max-pages' };
    const list = (returned) => ({ returned, total: 30 });
    assert.deepEqual(incompleteReasons({ facts: [{ page: 1, rows: 10, total: 30 }, { page: 2, rows: 10, total: 30 }, { page: 3, rows: 10, total: 30 }], list: list(30), paging }), []);
    const capped = incompleteReasons({ facts: [{ page: 1, rows: 10, total: 40 }, { page: 2, rows: 10, total: 40 }, { page: 3, rows: 10, total: 40 }], list: { returned: 30, total: 40 }, paging });
    assert.deepEqual(capped.map((x) => x.reason), ['page-cap']);
    const ended = incompleteReasons({ facts: [{ page: 1, rows: 10, total: 30 }, { page: 2, rows: 10, total: 30 }, { page: 3, rows: 0, total: 30 }], list: list(20), paging });
    assert.deepEqual(ended.map((x) => [x.reason, x.page, x.due]), [['empty-page', 3, 10]], 'an empty last page is the empty page, not the cap');
    const shrunk = incompleteReasons({ facts: [{ page: 1, rows: 10, total: 30 }, { page: 2, rows: 5, total: 15 }], list: { returned: 15, total: 15 }, paging: { ...paging, maxPages: 9 } });
    assert.deepEqual(shrunk.map((x) => x.reason), ['total-changed'], 'page 2 carried what ITS total said was due');
});

test('incompleteReasons: the rows due on a page follow from its page number and the total, not from what earlier pages carried', () => {
    // 664 rows, 10 a page: page 30 carries 9. By page_no / page_size page 67 still holds exactly rows 661-664 and page 68 is past the end.
    const facts = [];
    for (let page = 1; page <= 67; page += 1) facts.push({ page, rows: page === 30 ? 9 : page === 67 ? 4 : 10, total: 664 });
    facts.push({ page: 68, rows: 0, total: 664 });
    const got = incompleteReasons({ facts, list: { returned: 663, total: 664 }, paging: pagingOf({ all: true }) });
    assert.deepEqual(got.map((x) => [x.reason, x.page, x.rows, x.due]), [['short-page', 30, 9, 10]]);
    assert.deepEqual(got.map((x) => x.message), ['page 30 carried 9 rows where its total said 10 were due']);
    const five = incompleteReasons({ facts: [{ page: 1, rows: 5, total: 12 }, { page: 2, rows: 5, total: 12 }, { page: 3, rows: 1, total: 12 }],
        list: { returned: 11, total: 12 }, paging: pagingOf({ all: true, 'page-size': '5' }) });
    assert.deepEqual(five.map((x) => [x.reason, x.page, x.rows, x.due]), [['short-page', 3, 1, 2]], 'with --page-size 5 page 3 of 12 rows holds rows 11-12');
});

test('a short page in the middle of a long read: the one reason, and the read goes on to the page after the last', async () => {
    const p = platform({
        list: (page, size) => {
            const rows = slice((page - 1) * size + 1, page * size, 664);
            return answer(page === 30 ? rows.slice(1) : rows, 664, page, size);
        },
    });
    const r = await run([...BASE, '--all'], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(p.lists().length, 68, '663 rows after page 67: page 68 is asked for and answers none');
    assert.deepEqual([r.json().returned, r.json().total, r.json().complete], [663, 664, false]);
    assert.deepEqual(reasons(r.json()), ['short-page']);
    assert.doesNotMatch(r.err, /page 6[78]/);
});

// ---- windows ---------------------------------------------------------------------------------------------------------------------

test('--window: 7d is the default request; 1d and 30d send their date_type and dates; 30d leaves the six threshold fields out', async () => {
    const dflt = platform({ total: 3 });
    await run(BASE, dflt);
    const seven = platform({ total: 3 });
    const s = await run([...BASE, '--window', '7d'], seven);
    assert.deepEqual(q(seven.lists()[0]), q(dflt.lists()[0]), '--window 7d is the default request');
    assert.deepEqual([s.json().dateType, s.json().dateTypeName, s.json().window], ['21', '近7天', { begin: '2026-09-22', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'max_date − 6 days' }]);
    const one = platform({ total: 3 });
    const o = await run([...BASE, '--window', '1d'], one);
    assert.equal(o.code, 0, o.err);
    const oq = q(one.lists()[0]);
    assert.deepEqual([oq.date_type, oq.begin_date, oq.end_date], ['20', '2026/09/28 00:00:00', '2026/09/28 00:00:00']);
    assert.deepEqual(SIX.map((k) => oq[k]), ['false', 'false', 'false', 'false', '0', '0'], '近1天 carries the six fields as 近7天 does');
    assert.deepEqual([o.json().dateTypeName, o.json().window], ['近1天', { begin: '2026-09-28', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'max_date' }]);
    const thirty = platform({ total: 3 });
    const t = await run([...BASE, '--window', '30d'], thirty);
    assert.equal(t.code, 0, t.err);
    const tq = q(thirty.lists()[0]);
    assert.deepEqual([tq.date_type, tq.begin_date, tq.end_date], ['23', '2026/08/30 00:00:00', '2026/09/28 00:00:00']);
    for (const k of SIX) assert.equal(k in tq, false, `近30天 leaves ${k} out`);
    assert.deepEqual({ ...tq, date_type: '21', begin_date: q(dflt.lists()[0]).begin_date }, Object.fromEntries(Object.entries(q(dflt.lists()[0])).filter(([k]) => !SIX.includes(k))),
        'otherwise the default request');
    assert.deepEqual([t.json().dateTypeName, t.json().window], ['近30天', { begin: '2026-08-30', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'max_date − 29 days' }]);
    const none = platform({ list: () => { throw new Error('must not send'); } });
    for (const w of ['7', '90d', 'week', '']) assert.equal((await run([...BASE, '--window', w], none)).code, 2, w);
    assert.equal(none.sent.length, 0);
});

test('windows are Beijing days ending the configuration\'s last day with data (here: yesterday): across a month, a year, a leap day, and the clock\'s Beijing day', async () => {
    // the last day with data is the day before the old "today": the Beijing-day arithmetic of the windows is what it was
    const ending = (kind, today) => windowOf(kind, configAnswer({ latest: beijingDate(-1, Date.parse(`${today}T12:00:00+08:00`)) }));
    assert.deepEqual(ending('7d', '2026-09-29'), { kind: '7d', dateType: '21', name: '近7天', ...last7Days('2026-09-29'), latestDate: '2026-09-28', from: 'max_date − 6 days' }, '7d is the window the other 罗盘 lists send');
    for (const today of ['2026-01-01', '2026-03-01', '2028-03-01', '2026-10-31', '2027-01-07']) {
        assert.deepEqual({ begin: ending('7d', today).begin, end: ending('7d', today).end }, { begin: last7Days(today).begin, end: last7Days(today).end }, today);
    }
    assert.deepEqual([ending('1d', '2028-03-01').begin, ending('1d', '2028-03-01').end], ['2028-02-29', '2028-02-29']);
    assert.deepEqual([ending('30d', '2026-03-01').begin, ending('30d', '2026-03-01').end], ['2026-01-30', '2026-02-28']);
    assert.deepEqual([ending('30d', '2026-01-01').begin, ending('30d', '2026-01-01').end], ['2025-12-02', '2025-12-31']);
    assert.throws(() => windowOf('toString', configAnswer()), /unknown window/);
    // the window is the configuration's, whatever the clock says; the clock\'s day (Beijing\'s) only decides whether it ends yesterday
    const early = platform({ total: 1 });
    const e = await run([...BASE, '--window', '1d'], early, { now: () => Date.parse('2026-09-29T00:30:00+08:00') });
    assert.equal(q(early.lists()[0]).end_date, '2026/09/28 00:00:00');
    assert.equal(e.json().window.endsYesterday, true, 'half past midnight in Beijing is already the 29th there');
    const late = platform({ total: 1 });
    const l = await run([...BASE, '--window', '1d'], late, { now: () => Date.parse('2026-09-28T23:30:00+08:00') });
    assert.equal(q(late.lists()[0]).end_date, '2026/09/28 00:00:00', 'the window is the configuration\'s, whatever the clock says');
    assert.equal(l.json().window.endsYesterday, false, 'at 23:30 on the 28th yesterday is the 27th');
});

// ---- filters -----------------------------------------------------------------------------------------------------------------------

test('the filters send the page\'s fields; a sale or content type other than 全部 leaves the six threshold fields out', async () => {
    const at = async (argv) => {
        const p = platform({ total: 2 });
        const r = await run([...BASE, ...argv], p);
        assert.equal(r.code, 0, `${argv.join(' ')}: ${r.err}`);
        return { query: q(p.lists()[0]), res: r.json() };
    };
    const kw = await at(['--keyword', ' 测试 abc ']);
    assert.equal(kw.query.key_word, ' 测试 abc ', 'sent as given, as the page sends what was typed');
    assert.equal(kw.res.filters.keyword, ' 测试 abc ');
    const self = await at(['--sale-type', 'self']);
    assert.equal(self.query.sale_type, '2');
    for (const k of SIX) assert.equal(k in self.query, false, `sale type 自营 leaves ${k} out`);
    assert.equal((await at(['--sale-type', 'cooperate'])).query.sale_type, '3');
    const live = await at(['--content-type', 'live']);
    assert.equal(live.query.content_type, '2');
    for (const k of SIX) assert.equal(k in live.query, false, `content type 直播 leaves ${k} out`);
    assert.deepEqual(await Promise.all(['video', 'card', 'article'].map(async (c) => (await at(['--content-type', c])).query.content_type)), ['3', '4', '5']);
    const abnormal = await at(['--only-abnormal']);
    assert.equal(abnormal.query.only_abnormal, 'true');
    assert.equal(abnormal.query.only_drop_gmv, 'false', 'the six fields stay on the default tab, window and types');
    assert.equal(abnormal.res.filters.onlyAbnormal, true);
    const dflt = await at([]);
    assert.deepEqual(dflt.res.filters, {
        keyword: '', category: null, saleType: 'all', contentType: 'all', tab: 'all', onlyAbnormal: false, onlyDropGmv: false, onlyDropFlow: false,
    });
    assert.equal(dflt.query.only_abnormal, 'false');
});

test('--tab: the code the page sends; the 商品卡 tabs send 载体 商品卡 and no threshold fields; the other tabs keep them', async () => {
    const at = async (argv) => {
        const p = platform({ total: 2 });
        const r = await run([...BASE, ...argv], p);
        assert.equal(r.code, 0, `${argv.join(' ')}: ${r.err}`);
        return { query: q(p.lists()[0]), res: r.json() };
    };
    for (const [tab, code, six] of [['all', '0', true], ['top20', '1', true], ['card-top20', '2', false], ['card-low-cvt', '3', false], ['new', '4', true],
        ['advertised', '7', true], ['followed', '5', true]]) {
        const { query, res } = await at(['--tab', tab]);
        assert.equal(query.product_tab, code, tab);
        assert.equal(query.content_type, code === '2' || code === '3' ? '4' : '1', `${tab}: 载体`);
        assert.equal('only_drop_gmv' in query, six, `${tab}: the six threshold fields`);
        assert.equal(res.filters.tab, tab);
        assert.equal(res.filters.contentType, code === '2' || code === '3' ? 'card' : 'all');
    }
    assert.equal((await at(['--tab', 'card-top20', '--content-type', 'card'])).query.content_type, '4');
    const none = platform({ list: () => { throw new Error('must not send'); } });
    for (const argv of [['--tab', 'card-top20', '--content-type', 'live'], ['--tab', 'card-low-cvt', '--window', '30d'], ['--tab', 'card-low-cvt', '--window', '1d'],
        ['--tab', 'top'], ['--sale-type', 'mine'], ['--content-type', 'image'], ['--tab', 'constructor']]) {
        assert.equal((await run([...BASE, ...argv], none)).code, 2, argv.join(' '));
    }
    assert.equal(none.sent.length, 0);
});

test('thresholdFieldsSent: the page\'s rule, case by case', () => {
    const f = (opts) => thresholdFieldsSent(filtersOf(opts));
    assert.equal(f({}), true);
    assert.equal(f({ window: '1d' }), true);
    assert.equal(f({ window: '30d' }), false);
    assert.equal(f({ 'sale-type': 'self' }), false);
    assert.equal(f({ 'content-type': 'article' }), false);
    assert.equal(f({ tab: 'advertised' }), true);
    assert.equal(f({ tab: 'card-top20' }), false);
    assert.equal(f({ tab: 'followed', window: '30d' }), false);
    assert.equal(thresholdFieldsSent(DEFAULT_FILTERS), true);
});

test('--only-drop-gmv / --only-drop-flow: the thresholds are read first and sent as the page sends them (7-day on 7d, 1-day on 1d)', async () => {
    const p = platform({ total: 2 });
    const r = await run([...BASE, '--only-drop-gmv'], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.sent.map((x) => new URL(x.url).pathname), [RANGE, THRESHOLDS, LIST], 'the date configuration first, one thresholds read, then the list');
    assert.deepEqual(p.sent[1].headers, [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']], 'the headers of the captured thresholds request');
    const lq = q(p.lists()[0]);
    assert.deepEqual(SIX.map((k) => lq[k]), ['true', 'false', 'true', 'true', '30', '20'], 'each of the six from the answer read: the flags, the 7-day numbers');
    assert.deepEqual(r.json().thresholds, { source: 'shop', pay: { customized: true, oneDay: 12.5, sevenDays: 30 }, flow: { customized: true, oneDay: 7.5, sevenDays: 20 } });
    assert.deepEqual([r.json().filters.onlyDropGmv, r.json().filters.onlyDropFlow], [true, false]);
    const one = platform({ total: 2 });
    const o = await run([...BASE, '--only-drop-flow', '--window', '1d'], one);
    assert.equal(o.code, 0, o.err);
    assert.deepEqual(SIX.map((k) => q(one.lists()[0])[k]), ['false', 'true', 'true', 'true', '12.5', '7.5'], '近1天: the 1-day numbers');
    assert.equal(o.json().thresholds.source, 'shop');
    const plain = platform({ total: 2 });
    const pl = await run(BASE, plain);
    assert.deepEqual(plain.sent.map((x) => new URL(x.url).pathname), [RANGE, LIST], 'no drop filter: no thresholds read, the captured values (the date configuration is read first, as always)');
    assert.deepEqual(SIX.map((k) => q(plain.lists()[0])[k]), ['false', 'false', 'false', 'false', '0', '0']);
    assert.deepEqual(pl.json().thresholds, { source: 'captured', ...CAPTURED }, 'the result says the default sent the captured values, not the shop\'s');
    const thirty = platform({ total: 2 });
    const th = await run([...BASE, '--window', '30d'], thirty);
    assert.equal(th.json().thresholds, null, 'a request without the six fields sends no thresholds at all');
    const card = platform({ total: 2 });
    assert.equal((await run([...BASE, '--tab', 'card-top20'], card)).json().thresholds, null);
    const broken = platform({ thresholds: { st: 0, msg: '', data: { use_customize: 'yes' } } });
    const b = await run([...BASE, '--only-drop-gmv'], broken);
    assert.equal(b.code, 1);
    assert.match(b.err, /SCHEMA_MISMATCH/);
    assert.equal(broken.lists().length, 0, 'the list is not read on thresholds it cannot trust');
    const none = platform({ list: () => { throw new Error('must not send'); } });
    for (const argv of [['--only-drop-gmv', '--window', '30d'], ['--only-drop-flow', '--sale-type', 'self'], ['--only-drop-gmv', '--content-type', 'live'],
        ['--only-drop-gmv', '--tab', 'card-top20']]) {
        const u = await run([...BASE, ...argv], none);
        assert.equal(u.code, 2, argv.join(' '));
        assert.match(u.err, /only on the all, top20, new, advertised and followed tabs/);
    }
    assert.equal(none.sent.length, 0);
});

// ---- the category tree -----------------------------------------------------------------------------------------------------------

test('--category: the tree is read after the date configuration and before the list, the path is checked in it, cate_ids is the path less a trailing number 0', async () => {
    const at = async (path) => {
        const p = platform({ total: 2 });
        const r = await run([...BASE, '--category', path], p);
        assert.equal(r.code, 0, `${path}: ${r.err}`);
        return { p, query: q(p.lists()[0]), res: r.json() };
    };
    const two = await at('100,110');
    assert.deepEqual(two.p.sent.map((x) => new URL(x.url).pathname), [RANGE, TREE, LIST], 'the date configuration first, then the tree, then the list');
    assert.deepEqual(q(two.p.sent[1]), {}, 'the tree request carries no query');
    assert.deepEqual(two.p.sent[1].headers, [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']]);
    assert.deepEqual([two.query.cate_ids, two.query.cate_ids_original], ['100,110', '100,110']);
    assert.deepEqual(two.res.filters.category, { path: ['100', '110'], names: ['测试一级', '测试二级'] });
    assert.deepEqual([(await at('100,110,111')).query.cate_ids, (await at('100')).query.cate_ids], ['100,110,111', '100']);
    const all = await at('0');
    assert.deepEqual([all.query.cate_ids, all.query.cate_ids_original], ['', '0'], 'the page\'s default [0]');
    const under = await at('100,0');
    assert.deepEqual([under.query.cate_ids, under.query.cate_ids_original], ['100', '100,0']);
    const textZero = platform({ total: 2, tree: { st: 0, msg: '', data: { tree: { category_id: -1, category_name: '根', children: [{ category_id: '0', category_name: '全部' }] } } } });
    const tz = await run([...BASE, '--category', '0'], textZero);
    assert.equal(tz.code, 0, tz.err);
    assert.deepEqual([q(textZero.lists()[0]).cate_ids, q(textZero.lists()[0]).cate_ids_original], ['0', '0'], 'the page drops the NUMBER 0 only (0 === id)');
});

test('--category: an id the tree does not have is CATEGORY_NOT_FOUND after the date configuration and the tree, no list; a bad path sends nothing', async () => {
    const p = platform({ total: 2 });
    const r = await run([...BASE, '--category', '100,999'], p);
    assert.equal(r.code, 1);
    assert.match(r.err, /\[CATEGORY_NOT_FOUND\] --category: 999 is not a category under 100 of the 商品类目 picker; the list was not read/);
    assert.match(r.err, /hint: List the ids with --list-categories/);
    assert.deepEqual(p.sent.map((x) => new URL(x.url).pathname), [RANGE, TREE], 'the date configuration and the tree: the list is not read');
    assert.equal(r.out, '');
    const first = platform({ total: 2 });
    assert.match((await run([...BASE, '--category', '110'], first)).err, /110 is not a first-level category/, 'a path starts at the first level');
    const deep = platform({ total: 2 });
    assert.match((await run([...BASE, '--category', '100,110,111,1'], deep)).err, /1 is not a category under 100,110,111/);
    const none = platform({ list: () => { throw new Error('must not send'); } });
    for (const v of ['', 'a', '1,,2', '1, 2', '-1', '1.5']) assert.equal((await run([...BASE, '--category', v], none)).code, 2, JSON.stringify(v));
    assert.equal(none.sent.length, 0);
});

test('the category tree: a changed answer is SCHEMA_MISMATCH and the list is not read; a tree without children has no category', async () => {
    const bad = {
        'no data': { st: 0, msg: '' },
        'no tree': { st: 0, msg: '', data: {} },
        'children an object': { st: 0, msg: '', data: { tree: { children: {} } } },
        'node without id': { st: 0, msg: '', data: { tree: { children: [{ category_name: 'x' }] } } },
        'node with a text id': { st: 0, msg: '', data: { tree: { children: [{ category_id: 'abc', category_name: 'x' }] } } },
        'node without a name': { st: 0, msg: '', data: { tree: { children: [{ category_id: 100 }] } } },
        'children not a list': { st: 0, msg: '', data: { tree: { children: [{ category_id: 100, category_name: 'x', children: 'y' }] } } },
        'a deep node broken': { st: 0, msg: '', data: { tree: { children: [{ category_id: 100, category_name: 'x', children: [null] }] } } },
        'an id twice on a level': { st: 0, msg: '', data: { tree: { children: [{ category_id: 100, category_name: 'x' }, { category_id: '100', category_name: 'y' }] } } },
    };
    for (const [name, tree] of Object.entries(bad)) {
        const p = platform({ tree });
        const r = await run([...BASE, '--category', '100'], p);
        assert.equal(r.code, 1, name);
        assert.match(r.err, /SCHEMA_MISMATCH/, name);
        assert.equal(p.lists().length, 0, `${name}: the list is not read`);
    }
    assert.deepEqual(categoryTreeOf({ data: { tree: { category_id: -1, category_name: '根' } } }), []);
    const empty = platform({ tree: { st: 0, msg: '', data: { tree: { category_id: -1, category_name: '根' } } } });
    assert.match((await run([...BASE, '--category', '0'], empty)).err, /CATEGORY_NOT_FOUND/);
});

test('--list-categories prints the picker\'s tree with one GET and nothing else; with a list option it is a usage error', async () => {
    const p = platform();
    const r = await run([...BASE, '--list-categories'], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.sent.map((x) => new URL(x.url).pathname), [TREE]);
    assert.deepEqual(r.json().categories, [
        { id: '0', name: '全部', children: [] },
        { id: '100', name: '测试一级', children: [{ id: '0', name: '全部', children: [] }, { id: '110', name: '测试二级', children: [{ id: '111', name: '测试三级', children: [] }] }] },
    ]);
    assert.equal(r.json().command, 'product-list');
    assert.equal('rows' in r.json(), false);
    const none = platform({ list: () => { throw new Error('must not send'); } });
    for (const argv of [['--all'], ['--window', '30d'], ['--category', '100'], ['--raw'], ['--sort', 'pay_cnt'], ['--keyword', 'x'], ['--only-abnormal'], ['--max-pages', '2']]) {
        const u = await run([...BASE, '--list-categories', ...argv], none);
        assert.equal(u.code, 2, argv.join(' '));
        assert.match(u.err, /--list-categories prints the category tree only/);
    }
    assert.equal(none.sent.length, 0);
});

// ---- sort ------------------------------------------------------------------------------------------------------------------------

test('--sort / --order: sort_field and is_asc on every page; sort.confirmed from the answer\'s meta; sortedBy on every run', async () => {
    const p = platform({ total: 15, list: (page, size, query) => answer(slice((page - 1) * size + 1, page * size, 15), 15, page, size, { meta: meta({ [query.sort_field]: query.is_asc === 'true' ? 1 : -1 }) }) });
    const r = await run([...BASE, '--all', '--sort', 'pay_cnt'], p);
    assert.equal(r.code, 0, r.err);
    assert.ok(p.lists().every((x) => q(x).sort_field === 'pay_cnt' && q(x).is_asc === 'false'), 'every page carries the sort');
    assert.deepEqual(Object.keys(q(p.lists()[0])).slice(-4), ['page_no', 'page_size', 'sort_field', 'is_asc'], 'after the paging fields, as the page\'s hook merges them');
    assert.deepEqual(r.json().sort, { field: 'pay_cnt', order: 'desc', confirmed: true, sortable: true });
    assert.deepEqual(r.json().sortedBy, [{ field: 'pay_cnt', order: 'desc' }]);
    assert.doesNotMatch(r.err, /SORT_NOT_CONFIRMED/);
    const asc = platform({ total: 3 });
    const a = await run([...BASE, '--sort', 'pay_amt', '--order', 'asc'], asc);
    assert.equal(q(asc.lists()[0]).is_asc, 'true');
    assert.deepEqual(a.json().sort, { field: 'pay_amt', order: 'asc', confirmed: false, sortable: true }, 'the stand-in still marks pay_amt_exclude_refund');
    assert.match(a.err, /\[SORT_NOT_CONFIRMED\] asked pay_amt asc; page 1's answer marks pay_amt_exclude_refund desc as its order\n/);
    const dflt = platform({ total: 3 });
    const d = await run(BASE, dflt);
    assert.deepEqual(d.json().sortedBy, [{ field: 'pay_amt_exclude_refund', order: 'desc' }]);
    assert.equal('sort' in d.json(), false);
    const none = platform({ list: () => { throw new Error('must not send'); } });
    for (const argv of [['--order', 'asc'], ['--sort', 'product_info'], ['--sort', 'pay_cnt', '--order', 'up'], ['--sort', 'toString']]) {
        assert.equal((await run([...BASE, ...argv], none)).code, 2, argv.join(' '));
    }
    assert.equal(none.sent.length, 0);
});

test('sortedColumns: only sorted 1 / -1 mark the order (0 and the ±2 / ±3 variants do not); no meta marks nothing', () => {
    assert.deepEqual(sortedColumns({ meta: [{ index_name: 'a', sorted: 0 }, { index_name: 'b', sorted: 1 }, { index_name: 'c', sorted: -2 }, { index_name: 'd', sorted: 3 }, { index_name: 'e', sorted: -1 }] }),
        [{ field: 'b', order: 'asc' }, { field: 'e', order: 'desc' }]);
    assert.deepEqual(sortedColumns({ meta: [{ index_name: 'a', sorted: '-1' }, { sorted: -1 }, null] }), []);
    assert.deepEqual(sortedColumns({}), []);
    assert.deepEqual(sortedColumns(null), []);
});

test('a sort the answer marks on two columns is not confirmed, even when the first of them is the one asked for', async () => {
    const p = platform({ total: 3, list: (page, size) => answer(slice(1, 3, 3), 3, page, size, { meta: meta({ pay_cnt: -1, pay_amt: -1 }) }) });
    const r = await run([...BASE, '--sort', 'pay_amt'], p);
    assert.deepEqual(r.json().sortedBy, [{ field: 'pay_amt', order: 'desc' }, { field: 'pay_cnt', order: 'desc' }]);
    assert.equal(r.json().sort.confirmed, false);
    assert.match(r.err, /marks pay_amt desc, pay_cnt desc as its order/);
});

test('the column asked for, marked in the other order, is not confirmed', async () => {
    const p = platform({ total: 3, list: (page, size) => answer(slice(1, 3, 3), 3, page, size, { meta: meta({ pay_amt: -1 }) }) });
    const r = await run([...BASE, '--sort', 'pay_amt', '--order', 'asc'], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().sortedBy, [{ field: 'pay_amt', order: 'desc' }]);
    assert.deepEqual(r.json().sort, { field: 'pay_amt', order: 'asc', confirmed: false, sortable: true });
    assert.match(r.err, /\[SORT_NOT_CONFIRMED\] asked pay_amt asc; page 1's answer marks pay_amt desc as its order\n/);
});

test('sortedBy and sort.confirmed are page 1\'s: a later page that marks another column changes neither', async () => {
    const pages = (marks2) => (page, size) => answer(slice((page - 1) * size + 1, page * size, 15), 15, page, size, page === 1 ? {} : { meta: meta(marks2) });
    const p = platform({ total: 15, list: pages({ pay_cnt: 1 }) });
    const r = await run([...BASE, '--all', '--sort', 'pay_amt_exclude_refund'], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(p.lists().length, 2);
    assert.deepEqual(r.json().sortedBy, [{ field: 'pay_amt_exclude_refund', order: 'desc' }]);
    assert.equal(r.json().sort.confirmed, true);
    assert.doesNotMatch(r.err, /SORT_NOT_CONFIRMED/);
    const d = platform({ total: 15, list: pages({ pay_amt: 1 }) });
    assert.deepEqual((await run([...BASE, '--all'], d)).json().sortedBy, [{ field: 'pay_amt_exclude_refund', order: 'desc' }]);
});

test('sort.sortable: the page sorts a column only when page 1\'s head for it carries a numeric sorted; the note names a column without one', async () => {
    const heads = [{ index_name: 'product_info', index_display: '商品信息', children: [] },
        ...INDEXES.map((m) => (m === 'pay_cnt' ? { index_name: m, index_display: m, children: [] } : { index_name: m, index_display: m, children: [], sorted: m === 'pay_amt_exclude_refund' ? -1 : 0 }))];
    const p = platform({ total: 3, list: (page, size) => answer(slice(1, 3, 3), 3, page, size, { meta: heads }) });
    const r = await run([...BASE, '--sort', 'pay_cnt'], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(q(p.lists()[0]).sort_field, 'pay_cnt', 'sent all the same: whether the page offers it shows only in the answer');
    assert.deepEqual(r.json().sort, { field: 'pay_cnt', order: 'desc', confirmed: false, sortable: false });
    assert.match(r.err, /\[SORT_NOT_CONFIRMED\] asked pay_cnt desc; page 1's answer marks pay_amt_exclude_refund desc as its order; its column heads offer no sort on pay_cnt\n/);
    const zero = platform({ total: 3, list: (page, size) => answer(slice(1, 3, 3), 3, page, size, { meta: heads }) });
    const z = await run([...BASE, '--sort', 'pay_amt'], zero);
    assert.deepEqual(z.json().sort, { field: 'pay_amt', order: 'desc', confirmed: false, sortable: true }, 'sorted 0: a sortable column that is not the order');
    assert.doesNotMatch(z.err, /offer no sort/);
    assert.deepEqual(sortableColumns({ meta: heads }).includes('pay_cnt'), false);
    assert.deepEqual(sortableColumns({ meta: [{ index_name: 'a', sorted: 0 }, { index_name: 'b', sorted: '1' }, { index_name: 'c', sorted: null }, { index_name: 'd', sorted: -3 }, { sorted: 1 }, null] }),
        ['a', 'd']);
    assert.deepEqual(sortableColumns({}), []);
    assert.deepEqual(sortableColumns(null), []);
});

// ---- the query, field by field -----------------------------------------------------------------------------------------------------

test('productListQuery: the default is the captured request, its keys in the capture\'s order (the page\'s date state first: date_type, begin_date, end_date)', () => {
    const window = windowOf('7d', configAnswer()); // the last day with data is 2026-09-28
    const query = productListQuery({ window, page: 1 });
    assert.deepEqual(Object.keys(query), CAPTURED_KEYS);
    assert.deepEqual(query, {
        begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21', is_activity: 'false', activity_id: '', key_word: '',
        index_selected: INDEXES.join(','), sale_type: '1', content_type: '1', cate_ids: '', cate_ids_original: '0', product_tab: '0', only_abnormal: 'false',
        only_drop_gmv: 'false', only_drop_product_show: 'false', use_customize_gmv: 'false', use_customize_product_show: 'false', abnormal_threshold_gmv: '0',
        abnormal_threshold_product_show: '0', new_version: 'true', page_no: '1', page_size: '10',
    });
    const thirty = productListQuery({ window: windowOf('30d', configAnswer()), page: 2, pageSize: 5 });
    assert.equal('only_drop_gmv' in thirty, false, 'the window sent decides the rule, whatever the filters\' own window');
    assert.deepEqual([thirty.page_no, thirty.page_size], ['2', '5']);
});

test('the URL the transport gets carries the keys in the capture\'s order, on every page; 30d drops the six, a sort adds its two at the end', async () => {
    const keys = (req) => [...new URL(req.url).searchParams.keys()];
    const p = platform({ total: 15 });
    await run([...BASE, '--all'], p);
    assert.deepEqual(p.lists().map(keys), [CAPTURED_KEYS, CAPTURED_KEYS]);
    const thirty = platform({ total: 3 });
    await run([...BASE, '--window', '30d'], thirty);
    assert.deepEqual(keys(thirty.lists()[0]), CAPTURED_KEYS.filter((k) => !SIX.includes(k)));
    const sorted = platform({ total: 3 });
    await run([...BASE, '--sort', 'pay_cnt', '--order', 'asc'], sorted);
    assert.deepEqual(keys(sorted.lists()[0]), [...CAPTURED_KEYS, 'sort_field', 'is_asc']);
});

// ---- the help --------------------------------------------------------------------------------------------------------------------

test('help: says what the list covers and how to get the whole catalogue, the evidence as it stands, the window rule and the thresholds sent', () => {
    const h = help.replace(/\s+/g, ' ');
    // what the list is: not the catalogue (VALIDATION section 31), and how to read every product
    assert.match(h, /Every product the 罗盘 list carries for the window, with its 罗盘 figures/);
    assert.doesNotMatch(h, /Every product with its sales data/);
    assert.match(h, /node bin\/dy\.mjs compass product-list --all --out products\.json/, 'a fresh clone has no linked dy');
    assert.match(h, /The list is not the catalogue/);
    assert.match(h, /node bin\/dy\.mjs fxg products-tab --tab all/);
    assert.match(h, /join on productId; a product without a row here gets no figures from this command/);
    assert.match(h, /docs\/VALIDATION\.md, section 31/);
    // the evidence: later pages were read live on 2026-10-08; the options are still the page code's
    assert.doesNotMatch(h, /pages after the first[^.]*NOT seen/);
    assert.match(h, /every later page too \(2026-10-08/);
    assert.match(h, /the fields and values --all sends/);
    // and the windows and the tab that were read live on 2026-10-09 (docs/VALIDATION.md section 34), --all with four pages in flight (section 41): no longer "NOT seen sent live"
    assert.match(h, /Seen live since \(2026-10-09, docs\/VALIDATION\.md section 34\): --window 30d --all and --tab advertised --all, each read to its end and complete, and --window 1d \(page 1 only\);/);
    assert.match(h, /the same rows in the same order as one page after another \(section 41\)\. The filters, the other tabs, the sort and the category and thresholds reads come from the page's own code and were NOT seen sent live/);
    assert.doesNotMatch(h, /1d \/ 30d, the filters, the tabs/);
    // the paging words: pages, not requests; the extra reads counted
    assert.match(h, /--max-pages <n> stop after this many pages/);
    assert.match(h, /at most 503 requests a run/);
    // the window rule: the config's range overrides the days ending max_date; the command reads the config first (compass-product-list-window.test.mjs has the rest)
    assert.match(h, /min_date … max_date/);
    assert.match(h, /compass date-windows --biz shop_product_list --path \/shop\/commodity\/product-list/);
    // the thresholds the default sends
    assert.match(h, /the values captured on 2026-09-28 \(no custom threshold, every number 0\), not the shop's stored ones/);
    assert.match(h, /The result's thresholds says which were sent/);
    // the sort's two flags
    assert.match(h, /sort\.confirmed/);
    assert.match(h, /sort\.sortable/);
});

// ---- over HTTP -----------------------------------------------------------------------------------------------------------------------

test('over HTTP: --all pages through fetch the same way, one request a page', async () => {
    const file = sessionAt(['compass']);
    const ok = fakeFetch(withRange(({ url }) => {
        const page = Number(url.searchParams.get('page_no'));
        return answer(slice((page - 1) * 10 + 1, page * 10, 12), 12, page, 10);
    }));
    const r = await runHttp([...BASE, '--all', '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: COMMANDS, now: NOW } });
    assert.equal(r.code, 0, r.err);
    assert.equal(ok.calls.length, 3, 'the date configuration, then one request a page');
    assert.deepEqual(ok.calls.map((c) => new URL(c.url).searchParams.get('page_no')), [null, '1', '2']);
    assert.deepEqual([r.json().returned, r.json().complete, r.json().transport.kind], [12, true, 'http']);
});
