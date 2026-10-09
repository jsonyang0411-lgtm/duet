import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { main } from '../src/cli.mjs';
import { INDEXES } from '../src/commands/compass/product-list.mjs';
import { DyError } from '../src/errors.mjs';
import { LIST_HELP, LIST_OPTIONS, listOptions, readList } from '../src/read.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';
import { pageFactory } from './qianchuan-write-helpers.mjs';
import { RANGE, configAnswer } from './compass-product-list-fixtures.mjs';

// --fields and --format ndjson through the real dispatch, on real commands (compass product-list, fxg products-tab, qianchuan plan-product-candidates and uni-campaigns) and on
// small commands of their own. The platform is a stand-in; every id, name and figure is made up.

const NOW = () => Date.parse('2026-09-29T10:00:00+08:00');
/** A stand-in for stdout that behaves like a Writable: it keeps the text (and tells `onText`), and calls the write callback a moment later — a --format ndjson run waits for it. */
const healthy = (sink, onText = null) => ({ write: (text, callback) => { sink.push(text); onText?.(text); if (callback) setImmediate(callback, null); return true; } });
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dy-listout-'));
const mode = (file) => fs.statSync(file).mode & 0o777;

/**
 * One run through the real dispatch. `events` is one log of what happened in order: ['request', …] (the fake platform), ['write', text] (stdout) — so a test can say that
 * the rows of a page were out before the next page was asked for. `stdout` replaces the stand-in for stdout.
 */
async function run(argv, fake, { events = [], commands, stdout = null, env = {}, extra = {} } = {}) {
    const out = [];
    const err = [];
    if (fake) fake.events = events;
    const code = await main(argv, {
        stdout: stdout ?? healthy(out, (s) => events.push(['write', s])),
        stderr: { write: (s) => err.push(s) }, env, makeTransport: fake?.make, commands, now: NOW, ...extra,
    });
    if (fake) assert.equal(fake.box.closed, fake.box.made, `every transport that was opened is closed again (${argv.join(' ')})`);
    return {
        code, out: out.join(''), err: err.join(''), events,
        json: () => JSON.parse(out.join('')),
        lines: () => out.join('').split('\n').filter(Boolean).map((l) => JSON.parse(l)),
        rows: () => out.join('').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((l) => !('_summary' in l)),
        summary: () => out.join('').split('\n').filter(Boolean).map((l) => JSON.parse(l)).at(-1)._summary,
    };
}
const kinds = (r) => r.events.map((e) => e[0]).join(' ');
const linesIn = (text) => text.split('\n').filter(Boolean).length;

/** A stand-in platform: `handle(req, nth)` answers; transports made and closed are counted; every request is logged in the run's event log. */
function platform(handle, { eventOf = (req) => ['request', new URL(req.url).pathname] } = {}) {
    const sent = [];
    const box = { made: 0, closed: 0 };
    const self = {
        sent, box, events: [],
        make: () => {
            box.made += 1;
            return {
                async request(req) {
                    sent.push(req);
                    self.events.push(eventOf(req));
                    const out = handle(req, sent.length);
                    if (out instanceof Error) throw out;
                    const body = typeof out === 'string' ? out : JSON.stringify(out);
                    return { sent: true, status: 200, text: body, responseURL: req.url, signing: {} };
                },
                async evaluate() { return { aavid: '5550001', gfversion: '9.9.9.1' }; },
                close() { box.closed += 1; },
            };
        },
    };
    return self;
}

// ---- compass product-list ------------------------------------------------------------------------------------------------------

const LIST = '/compass_api/shop/product/product/product_list';
const nested = (name, iv) => ({ [name]: { [`${name}_index_values`]: { cell_type: 2, children: [], index_values: iv } } });
const text = (s) => ({ cell_type: 1, children: [], value: { unit: 1, value_str: s } });
const pid = (n) => `31000000000${String(n).padStart(8, '0')}`;
function plRow(n) {
    const cells = {};
    INDEXES.forEach((name, i) => Object.assign(cells, nested(name, { value: { unit: i < 4 ? 3 : 5, value: 100 * n + i }, extra_value: {} })));
    return {
        cell_info: {
            ...cells,
            product_info: { product_id_value: text(pid(n)), product_name_value: text(`测试商品${n}`), is_tracked_value: text(''), abnormal_status_value: text('') },
            fluctuation_analysis: { fluctuation_analysis_index_values: { cell_type: 1, children: [], index_values: { value: { unit: 1, value_str: '' } } } },
        },
        extra: {},
    };
}
const plMeta = () => [
    { index_name: 'product_info', index_display: '商品信息', children: [] },
    ...INDEXES.map((m) => ({ index_name: m, index_display: m, children: [], sorted: m === 'pay_amt_exclude_refund' ? -1 : 0 })),
];
const isRange = (req) => new URL(req.url).pathname === RANGE;
/** What the log of a run says of a product-list request: 'config' for the date configuration read before the list, else the page asked for. */
const plEvent = (req) => ['request', isRange(req) ? 'config' : Number(new URL(req.url).searchParams.get('page_no'))];
/** The list of `total` products, paged as asked; `failFrom(page)` (when given) makes that page and the ones after it answer a platform error. The date configuration every run reads first is answered (the last day with data is yesterday). */
function productList({ total = 25, failFrom = null } = {}) {
    return platform((req) => {
        if (isRange(req)) return configAnswer();
        const q = Object.fromEntries(new URL(req.url).searchParams);
        const page = Number(q.page_no);
        const size = Number(q.page_size);
        if (failFrom !== null && page >= failFrom) return { st: 500, code: 500, msg: '测试错误' };
        const rows = [];
        for (let n = (page - 1) * size + 1; n <= Math.min(page * size, total); n += 1) rows.push(plRow(n));
        return { st: 0, msg: '', data: rows, meta: plMeta(), page_result: { page_no: page, page_size: size, total } };
    }, { eventOf: plEvent });
}
const PL = ['compass', 'product-list'];
// `--all` reads four pages at a time on the page transport (read-fast). The tests below that describe the read ONE PAGE AFTER ANOTHER — a page's lines out before the next page is asked for, the
// request log, an error on page 3 with nothing asked beyond it — say `--concurrency 1` (ONE). The same properties at four pages in flight, over the same stand-ins, are in
// test/list-output-concurrency.test.mjs.
const ONE = ['--concurrency', '1'];

test('product-list --all --format ndjson: the rows of a page are written before the next page is asked for; the last line is the summary; nothing is held back', async () => {
    const fake = productList();
    const r = await run([...PL, '--all', ...ONE, '--format', 'ndjson'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(kinds(r), 'request request write request write request write write', 'the date configuration, then: request, its rows, request, its rows … and the summary last');
    assert.deepEqual(r.events.filter((e) => e[0] === 'write').map((e) => linesIn(e[1])), [10, 10, 5, 1]);
    assert.deepEqual(r.events.filter((e) => e[0] === 'request').map((e) => e[1]), ['config', 1, 2, 3]);
    const rows = r.rows();
    assert.equal(rows.length, 25);
    assert.deepEqual(rows.map((x) => x.productId), Array.from({ length: 25 }, (_, i) => pid(i + 1)), 'in page order');
    assert.equal(rows[0].metrics.pay_amt.value, 103);
    const lines = r.lines();
    assert.deepEqual(Object.keys(lines.at(-1)), ['_summary']);
    const summary = r.summary();
    assert.deepEqual([summary.total, summary.returned, summary.complete, summary.pages], [25, 25, true, 3]);
    assert.deepEqual(summary.window, { begin: '2026-09-22', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'max_date − 6 days' }, 'the summary carries the window block whole');
    assert.equal('rows' in summary, false);
    assert.equal(r.err, '');
});

test('product-list: the ndjson rows are the JSON result\'s rows, and the summary is the JSON result without them — everything else, in the same order', async () => {
    const json = await run([...PL, '--all'], productList());
    const nd = await run([...PL, '--all', '--format', 'ndjson'], productList());
    const whole = json.json();
    assert.deepEqual(nd.rows(), whole.rows);
    const { rows, ...rest } = whole;
    assert.deepEqual(nd.summary(), rest);
    assert.deepEqual(Object.keys(nd.summary()), Object.keys(rest));
});

test('product-list --fields: every row cut down to the paths asked, a missing path null, ids stay text; the name no row has is a note on stderr, not an error', async () => {
    const r = await run([...PL, '--all', '--format', 'ndjson', '--fields', 'productId,name,metrics.pay_amt.value,metrics.pay_amt.unit,tags.0,nope.deeper'], productList({ total: 12 }));
    assert.equal(r.code, 0, r.err);
    const rows = r.rows();
    assert.equal(rows.length, 12);
    assert.deepEqual(Object.keys(rows[0]), ['productId', 'name', 'metrics.pay_amt.value', 'metrics.pay_amt.unit', 'tags.0', 'nope.deeper']);
    assert.deepEqual(rows[0], { productId: pid(1), name: '测试商品1', 'metrics.pay_amt.value': 103, 'metrics.pay_amt.unit': 'fen', 'tags.0': null, 'nope.deeper': null });
    assert.strictEqual(typeof rows[0].productId, 'string');
    assert.match(r.err, /^note: --fields: no returned row has a field called "nope" /m);
    assert.match(r.err, /the first row has: productId, name, tags, abnormalStatus, tracked, fluctuationAnalysis, metrics/);
    assert.equal(r.err.split('\n').filter((l) => l.startsWith('note:')).length, 1, 'said once');
    assert.deepEqual(r.summary().fields, ['productId', 'name', 'metrics.pay_amt.value', 'metrics.pay_amt.unit', 'tags.0', 'nope.deeper']);
    assert.equal(r.summary().returned, 12);
});

test('product-list --fields with the JSON output: rows cut down, `fields` after `command`, every other key of the result as it was', async () => {
    const full = (await run([...PL, '--all'], productList({ total: 12 }))).json();
    const cut = await run([...PL, '--all', '--fields', 'productId,metrics.pay_cnt.value'], productList({ total: 12 }));
    assert.equal(cut.code, 0, cut.err);
    const res = cut.json();
    assert.deepEqual(res.fields, ['productId', 'metrics.pay_cnt.value']);
    assert.deepEqual(res.rows, full.rows.map((x) => ({ productId: x.productId, 'metrics.pay_cnt.value': x.metrics.pay_cnt.value })));
    const { rows: _a, fields: _b, ...restCut } = res;
    const { rows: _c, ...restFull } = full;
    assert.deepEqual(restCut, restFull);
    assert.deepEqual(Object.keys(res).slice(0, 3), ['site', 'command', 'fields']);
});

test('product-list --limit and --max-pages with ndjson: exactly the rows the JSON output returns, the summary says it is not complete', async () => {
    const limited = await run([...PL, '--all', '--limit', '15', '--format', 'ndjson'], productList());
    assert.equal(limited.code, 0, limited.err);
    assert.equal(limited.rows().length, 15);
    assert.deepEqual([limited.summary().returned, limited.summary().complete, limited.summary().pages], [15, false, 2]);
    assert.ok(limited.summary().incomplete.some((i) => i.reason === 'limit'));
    assert.match(limited.err, /\[INCOMPLETE\]/, 'the notes stay on stderr');
    assert.deepEqual(limited.rows(), (await run([...PL, '--all', '--limit', '15'], productList())).json().rows);
    const capped = await run([...PL, '--max-pages', '2', '--format', 'ndjson'], productList());
    assert.equal(capped.rows().length, 20);
    assert.equal(capped.summary().complete, false);
    assert.equal(capped.events.filter((e) => e[0] === 'request').length, 3, 'the date configuration and two pages');
    const first = await run([...PL, '--format', 'ndjson'], productList());
    assert.equal(first.rows().length, 10, 'the default is page 1');
});

test('product-list --raw with ndjson: the platform\'s rows, as sent, one to a line', async () => {
    const r = await run([...PL, '--limit', '3', '--raw', '--format', 'ndjson'], productList());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.rows(), [plRow(1), plRow(2), plRow(3)]);
    const f = await run([...PL, '--limit', '2', '--raw', '--format', 'ndjson', '--fields', 'cell_info.product_info.product_id_value.value.value_str,extra'], productList());
    assert.deepEqual(f.rows(), [
        { 'cell_info.product_info.product_id_value.value.value_str': pid(1), extra: {} },
        { 'cell_info.product_info.product_id_value.value.value_str': pid(2), extra: {} },
    ]);
});

test('product-list: an error on page 3 — the rows of pages 1 and 2 are already out, the last line says the run failed and why, the exit code and stderr are the error\'s own', async () => {
    const r = await run([...PL, '--all', ...ONE, '--format', 'ndjson'], productList({ failFrom: 3 }));
    assert.equal(r.code, 1);
    assert.match(r.err, /\[PLATFORM_ERROR\].*商品列表 page 3.*测试错误/);
    assert.equal(r.rows().length, 20, 'what was read is not lost');
    assert.equal(kinds(r), 'request request write request write request write', 'the configuration, page 1 and its rows, page 2 and its rows, page 3 (the error), and the summary that says so');
    const summary = r.summary();
    assert.deepEqual([summary.site, summary.command, summary.complete, summary.returned], ['compass', 'product-list', false, 20]);
    assert.equal(summary.error.code, 'PLATFORM_ERROR');
    assert.equal(summary.error.exitCode, 1);
    assert.match(summary.error.message, /^商品列表 page 3: .*测试错误/);
    assert.ok(!summary.error.message.startsWith('['), 'the code is a field of its own, not a prefix of the message');
    const json = await run([...PL, '--all'], productList({ failFrom: 3 }));
    assert.equal(json.out, '', 'the JSON output still prints nothing when the run fails');
});

test('product-list: an error on the first page still ends with a summary line; a login (77) and a wall (76) carry their exit codes in it', async () => {
    const first = await run([...PL, '--format', 'ndjson'], platform((req) => (isRange(req) ? configAnswer() : { st: 500, code: 500, msg: '测试错误' })));
    assert.equal(first.code, 1);
    assert.deepEqual(first.lines().length, 1);
    assert.deepEqual([first.summary().returned, first.summary().complete, first.summary().error.code], [0, false, 'PLATFORM_ERROR']);
    assert.match(first.summary().error.message, /^商品列表 page 1: /);
    const login = await run([...PL, '--format', 'ndjson'], platform((req) => (isRange(req) ? configAnswer() : { code: 10008, msg: '登录信息已失效，请重新登录~' })));
    assert.equal(login.code, 77);
    assert.equal(login.summary().error.exitCode, 77);
    assert.equal(login.summary().error.code, 'SESSION_EXPIRED');
    const wall = await run([...PL, '--all', ...ONE, '--format', 'ndjson'], (() => {
        const f = productList();
        const make = f.make;
        // the third request is page 2 (the date configuration was the first, page 1 the second)
        f.make = () => { const t = make(); const req = t.request; t.request = async (r) => { const out = await req(r); return f.sent.length === 3 ? { ...out, status: 429 } : out; }; return t; };
        return f;
    })());
    assert.equal(wall.code, 76);
    assert.equal(wall.rows().length, 10, 'page 2 was the wall: page 1 was out');
    assert.equal(wall.summary().error.exitCode, 76);
    assert.equal(wall.summary().error.code, 'RISK_CONTROL');
});

test('product-list: an error on the date configuration, read before page 1, ends with a summary line as well (no row, no list request); a login (77) and a wall (76) carry their exit codes', async () => {
    const refused = platform((req) => (isRange(req) ? { st: 500, code: 500, msg: '测试错误' } : { st: 0, msg: '', data: [], meta: [], page_result: { page_no: 1, page_size: 10, total: 0 } }), { eventOf: plEvent });
    const first = await run([...PL, '--all', '--format', 'ndjson'], refused);
    assert.equal(first.code, 1);
    assert.deepEqual(first.lines().length, 1);
    assert.deepEqual([first.summary().returned, first.summary().complete, first.summary().error.code], [0, false, 'PLATFORM_ERROR']);
    assert.match(first.summary().error.message, /^商品列表 date configuration \(data_range_v2\): .*测试错误/);
    assert.equal(kinds(first), 'request write', 'the configuration was asked, nothing else; then the summary');
    const login = await run([...PL, '--format', 'ndjson'], platform((req) => (isRange(req) ? { code: 10008, msg: '登录信息已失效，请重新登录~' } : { st: 0, msg: '', data: [], meta: [], page_result: { page_no: 1, page_size: 10, total: 0 } })));
    assert.equal(login.code, 77);
    assert.equal(login.summary().error.code, 'SESSION_EXPIRED');
    const wall = productList();
    const make = wall.make;
    wall.make = () => { const t = make(); const req = t.request; t.request = async (r) => { const out = await req(r); return { ...out, status: 429 }; }; return t; };
    const w = await run([...PL, '--all', '--format', 'ndjson'], wall);
    assert.equal(w.code, 76);
    assert.equal(wall.sent.length, 1, 'the wall on the configuration: nothing is asked after it');
    assert.deepEqual([w.summary().error.exitCode, w.summary().error.code, w.summary().returned], [76, 'RISK_CONTROL', 0]);
});

test('product-list: a page that opens with the first row of an earlier page is refused (SCHEMA_MISMATCH) and its rows are not written', async () => {
    const same = platform((req) => {
        if (isRange(req)) return configAnswer();
        const q = Object.fromEntries(new URL(req.url).searchParams);
        return { st: 0, msg: '', data: [plRow(1), plRow(2)], meta: plMeta(), page_result: { page_no: Number(q.page_no), page_size: 10, total: 40 } };
    }, { eventOf: plEvent });
    const r = await run([...PL, '--max-pages', '3', '--page-size', '2', '--format', 'ndjson'], same);
    assert.equal(r.code, 1);
    assert.match(r.err, /\[SCHEMA_MISMATCH\].*page 2 opens with the same first row as page 1/);
    assert.equal(r.rows().length, 2, 'only page 1: the repeated page was refused before it was written');
    assert.equal(r.summary().returned, 2);
});

test('a run that stops on an error after pages were written says so on stderr, after the hint: those rows were returned — "Nothing was returned" is true of a JSON result only', async () => {
    const repeated = () => platform((req) => {
        if (isRange(req)) return configAnswer();
        const q = Object.fromEntries(new URL(req.url).searchParams);
        return { st: 0, msg: '', data: [plRow(1), plRow(2)], meta: plMeta(), page_result: { page_no: Number(q.page_no), page_size: 10, total: 40 } };
    }, { eventOf: plEvent });
    const argv = [...PL, '--max-pages', '3', '--page-size', '2'];
    const nd = await run([...argv, '--format', 'ndjson'], repeated());
    assert.equal(nd.code, 1);
    const lines = nd.err.split('\n');
    const at = lines.findIndex((l) => /^hint: Reading on would repeat rows\. Nothing was returned\.$/.test(l));
    assert.ok(at > 0, nd.err);
    assert.equal(lines[at + 1], 'note: --format ndjson: 2 rows were already returned (written to stdout) before this error — rows of the listing, not all of it; the last line is a summary with complete: false and the error');
    assert.equal(nd.rows().length, 2);
    const json = await run(argv, repeated());
    assert.equal(json.code, 1);
    assert.match(json.err, /Nothing was returned\./);
    assert.doesNotMatch(json.err, /--format ndjson/, 'a JSON run wrote no rows: the hint is true as it stands');
    const first = await run([...argv, '--format', 'ndjson'], platform((req) => (isRange(req) ? configAnswer() : { st: 500, code: 500, msg: '测试错误' })));
    assert.doesNotMatch(first.err, /already returned/, 'an error on the first page: no row was written, nothing to add');
    const d = dir();
    const file = path.join(d, 'rows.ndjson');
    const out = await run([...argv, '--format', 'ndjson', '--out', file], repeated());
    assert.match(out.err, new RegExp(`note: --format ndjson: 2 rows were already returned \\(written to ${file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\) before this error`));
});

test('--out with ndjson: the lines go to the file (0600), nothing to stdout, stderr says where; the summary and an error summary are in the file too', async () => {
    const d = dir();
    const file = path.join(d, 'products.ndjson');
    const r = await run([...PL, '--all', '--format', 'ndjson', '--out', file], productList({ total: 12 }));
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out, '');
    assert.match(r.err, new RegExp(`^wrote ${file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'));
    assert.equal(mode(file), 0o600);
    const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    assert.equal(lines.length, 13);
    assert.equal(lines.at(-1)._summary.returned, 12);

    const failing = await run([...PL, '--all', '--format', 'ndjson', '--out', file], productList({ failFrom: 2 }));
    assert.equal(failing.code, 1);
    const after = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    assert.equal(after.length, 11, 'truncated by this run: its ten rows and its summary');
    assert.equal(after.at(-1)._summary.error.code, 'PLATFORM_ERROR');
    assert.equal(failing.out, '');
});

test('--out with ndjson that cannot be written is a usage error before the platform is asked; a usage error of the command leaves the earlier file alone', async () => {
    const d = dir();
    const missing = productList();
    const r = await run([...PL, '--all', '--format', 'ndjson', '--out', path.join(d, 'missing', 'p.ndjson')], missing);
    assert.equal(r.code, 2);
    assert.match(r.err, /\[USAGE\] --out .*p\.ndjson: its directory does not exist/);
    assert.equal(missing.sent.length, 0);
    assert.equal(missing.box.made, 0, 'no transport was even made');
    assert.equal(r.out, '');
    const blank = productList();
    const b = await run([...PL, '--all', '--format', 'ndjson', '--out', ''], blank);
    assert.equal(b.code, 2, 'an empty path is a path that cannot be written, not "stdout"');
    assert.equal(blank.sent.length, 0);
    assert.equal(b.out, '');
    const file = path.join(d, 'earlier.ndjson');
    fs.writeFileSync(file, 'the earlier result\n');
    const bad = productList();
    const u = await run([...PL, '--format', 'ndjson', '--out', file, '--window', '9d'], bad);
    assert.equal(u.code, 2);
    assert.equal(fs.readFileSync(file, 'utf8'), 'the earlier result\n');
    assert.equal(bad.sent.length, 0);
});

test('usage errors of the two options come before anything is opened, sent or written: exit 2, an empty stdout', async () => {
    for (const [argv, words] of [
        [['--format', 'xml'], /--format must be json or ndjson \(got "xml"\)/],
        [['--format', 'NDJSON'], /--format must be json or ndjson/],
        [['--fields', ''], /--fields needs at least one field name/],
        [['--fields', 'a,,b'], /--fields has an empty name/],
        [['--fields', 'a..b', '--format', 'ndjson'], /single dots/],
        [['--list-categories', '--fields', 'id'], /--list-categories prints the category tree only; it does not go with --fields/],
        [['--list-categories', '--format', 'ndjson'], /does not go with --format/],
    ]) {
        const fake = productList();
        const r = await run([...PL, ...argv], fake);
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.match(r.err, words, argv.join(' '));
        assert.equal(r.out, '', argv.join(' '));
        assert.equal(fake.box.made, 0, `${argv.join(' ')}: no transport made`);
        assert.equal(fake.sent.length, 0);
    }
});

test('--format json is the default: the same bytes with and without it; --format ndjson on a command that has no such option is an unknown option', async () => {
    const plain = await run([...PL, '--all'], productList({ total: 12 }));
    const explicit = await run([...PL, '--all', '--format', 'json'], productList({ total: 12 }));
    assert.equal(explicit.out, plain.out);
    assert.equal(explicit.err, plain.err);
    const write = await run(['compass', 'follow-product', '--format', 'ndjson'], null);
    assert.equal(write.code, 2);
    assert.match(write.err, /unknown option --format/);
    const doctor = await run(['sites', '--fields', 'id'], null);
    assert.equal(doctor.code, 2);
});

// ---- fxg products-tab ------------------------------------------------------------------------------------------------------------

const tabRow = (n, over = {}) => ({
    product_id: `30000000000000000${String(n).padStart(2, '0')}`, name: `测试商品${n}`, status: 1, check_status: 7, price_lower: 990, price_higher: 1990, discount_price: 990, market_price: 2990,
    stock_num: n, sell_num: 2, sell_num_30d: 1, category_name: '测试类目', create_time: '2030-01-01 00:00:00', update_time: '2030-01-02 00:00:00', ...over,
});
function tabList(total) {
    return platform((req) => {
        const q = Object.fromEntries(new URL(req.url).searchParams);
        const page = Number(q.page);
        const size = Number(q.pageSize);
        const data = [];
        for (let n = page * size + 1; n <= Math.min((page + 1) * size, total); n += 1) data.push(tabRow(n));
        return { st: 0, code: 0, msg: 'success', data, total, page, size };
    }, { eventOf: (req) => ['request', Number(new URL(req.url).searchParams.get('page'))] });
}
const TAB = ['fxg', 'products-tab', '--tab', 'offline'];

test('fxg products-tab: ndjson with --fields, pages counted from 0, the page size and --raw as ever', async () => {
    const r = await run([...TAB, '--page-size', '4', '--format', 'ndjson', '--fields', 'productId,statusName,stockNum'], tabList(10));
    assert.equal(r.code, 0, r.err);
    assert.equal(kinds(r), 'request write request write request write write');
    assert.deepEqual(r.events.filter((e) => e[0] === 'request').map((e) => e[1]), [0, 1, 2]);
    assert.deepEqual(r.rows().slice(0, 2), [
        { productId: '3000000000000000001', statusName: '下线', stockNum: 1 },
        { productId: '3000000000000000002', statusName: '下线', stockNum: 2 },
    ]);
    assert.equal(r.rows().length, 10);
    assert.deepEqual([r.summary().tab, r.summary().tabLabel, r.summary().total, r.summary().complete], ['offline', '已下架', 10, true]);
    const raw = await run([...TAB, '--raw', '--format', 'ndjson', '--fields', 'product_id,stock_num,check_status'], tabList(3));
    assert.deepEqual(raw.rows()[2], { product_id: '3000000000000000003', stock_num: 3, check_status: 7 });
    assert.equal(linesIn((await run([...TAB, '--format', 'ndjson'], tabList(0))).out), 1, 'an empty listing is the summary alone');
});

test('fxg products-tab over HTTP: the summary carries the transport block like the JSON result does', async () => {
    const file = sessionAt(['fxg']);
    const fetch = fakeFetch(({ url }) => {
        const page = Number(url.searchParams.get('page'));
        const size = Number(url.searchParams.get('pageSize'));
        const data = [];
        for (let n = page * size + 1; n <= Math.min((page + 1) * size, 3); n += 1) data.push(tabRow(n));
        return { st: 0, code: 0, msg: 'success', data, total: 3, page, size };
    });
    const argv = [...TAB, '--page-size', '2', '--transport', 'http', '--session-file', file];
    const ndOut = [];
    const nd = await runHttp([...argv, '--format', 'ndjson'], { fetch, extra: { stdout: healthy(ndOut) } });
    assert.equal(nd.code, 0, nd.err);
    const lines = ndOut.join('').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    assert.equal(lines.length, 4);
    assert.equal(lines.at(-1)._summary.transport.kind, 'http');
    assert.equal(lines.at(-1)._summary.transport.platformRequests, 2);
    const json = await runHttp(argv, { fetch: fakeFetch((c) => fetch.calls.length >= 0 && JSON.parse('{"st":0,"code":0,"msg":"success","data":[],"total":0,"page":0,"size":2}')) });
    assert.equal(json.json().transport.kind, 'http');
    assert.deepEqual(Object.keys(lines.at(-1)._summary).at(-1), 'transport', 'the transport is the last key, as in the JSON result');
});

// ---- qianchuan plan-product-candidates ------------------------------------------------------------------------------------------------

const CAND = '/ad/api/creation/v1/product/list-products';
const AWEME = '9200000000000011';
const cpid = (n) => String(3000000000000000000n + BigInt(n));
const prod = (n, info = {}) => ({
    productInfo: {
        id: cpid(n), productId: cpid(n), name: `测试商品${n}`, priceLower: 1000 + n * 7, sellNum: 50 + n, purchasableStockNum: 900 + n, auditTime: String(1780000000 + n * 3600),
        categoryDetail: { firstCname: '一级测试', secondCname: '二级测试', thirdCname: `三级测试${n}`, fourthCname: '' },
        ecpProductTagText: [{ label: `测试标签${n}`, desc: '' }],
        isInUniPromShop: false, isCreateRoi2Limit: false, hasRelatedStarTask: false, shopName: '测试店铺甲乙丙', ...info,
    },
});
const ok = (data) => ({ status_code: 0, message: 'success', data });
function candidates(total, { limited = [] } = {}) {
    return platform((req) => {
        const p = new URL(req.url).pathname;
        const q = Object.fromEntries(new URL(req.url).searchParams);
        if (p === '/ad/api/v1/account/user/info') return ok({ accountInfo: { advId: '5550001', ecpAccountType: 1 }, shopInfo: { shopId: '7770001' } });
        if (p === '/ad/api/v1/account/user/get-whitelist') {
            return ok({ inStarWhiteList: false, inStarOrAllianceWhiteList: false, dualCommissionCreationDeliveryLogic: false, hitProductNobidAllowList: false });
        }
        if (p === '/ad/api/creation/v1/aweme/get-aweme-list-v2') {
            return ok({
                bindAwemeUserInfos: [{
                    userId: AWEME, hasShopPermission: true, awemeUserInfo: { id: AWEME, name: '测试昵称', uniqueId: 'ceshi_unique', showId: 'ceshi_show', shortId: 'ceshi_short' },
                    authTypes: [2], highestAuthType: 5, authStatus: 2, multiAwemeUniPromAuthStatus: 1, startTime: '0', endTime: '1900000000', isAwemeC: false, isCancellationProgress: false,
                    allianceInfo: { isAllianceTalent: false, allowAllianceTalentAutoAuth: false },
                    productUniPromApplyInfo: { applyType: 0, canApply: false, canControl: false, hasApplied: false, hasAuthorized: true }, productUniPromInfo: { isAllowMall: false },
                }],
                pagination: { page: q.page, pageSize: q.pageSize, totalPage: '1', totalNum: '1' },
            });
        }
        if (p === CAND) {
            const page = Number(q.page);
            const size = Number(q.pageSize);
            const infos = [];
            for (let n = (page - 1) * size + 1; n <= Math.min(page * size, total); n += 1) infos.push(prod(n, limited.includes(n) ? { isCreateRoi2Limit: true } : {}));
            return ok({
                productListInfos: infos, pagination: { page: String(page), pageSize: String(size), totalPage: String(Math.ceil(total / size)), totalNum: String(total), cursor: '', hasMore: page * size < total },
                productTagDescs: [], extra: {},
            });
        }
        throw new Error(`unexpected request ${p}`);
    }, { eventOf: (req) => (new URL(req.url).pathname === CAND ? ['request', Number(new URL(req.url).searchParams.get('page'))] : ['read', new URL(req.url).pathname]) });
}
const CD = ['qianchuan', 'plan-product-candidates', '--aweme', AWEME];

test('plan-product-candidates: the projected rows are written as their pages are read, and they are the rows of the JSON output; the summary holds the rest of the result', async () => {
    const nd = await run([...CD, '--page-size', '10', '--format', 'ndjson'], candidates(25, { limited: [3] }));
    assert.equal(nd.code, 0, nd.err);
    assert.match(kinds(nd), /read read read request write request write request write write$/);
    const json = await run([...CD, '--page-size', '10'], candidates(25, { limited: [3] }));
    const whole = json.json();
    assert.equal(whole.rows.length, 25);
    assert.deepEqual(nd.rows(), whole.rows);
    const { rows, ...rest } = whole;
    assert.deepEqual(nd.summary(), rest);
    for (const key of ['aweme', 'picker', 'summary', 'search', 'evidence', 'caveats']) assert.ok(key in nd.summary(), key);
    assert.deepEqual(nd.summary().summary.available, 24);
    assert.equal(nd.summary().summary.unavailable, 1);
    assert.equal(nd.rows()[2].available, false, 'the third product has a plan already');
});

test('plan-product-candidates: --raw and --limit and --fields — the platform\'s rows, the summary still made from the rows returned', async () => {
    const raw = await run([...CD, '--page-size', '10', '--limit', '12', '--raw', '--format', 'ndjson'], candidates(25, { limited: [3] }));
    assert.equal(raw.code, 0, raw.err);
    assert.equal(raw.rows().length, 12);
    assert.deepEqual(raw.rows()[0], prod(1));
    assert.equal(raw.summary().returned, 12);
    assert.equal(raw.summary().summary.unavailable, 1, 'made from the 12 rows returned, not from all 25');
    const rawJson = (await run([...CD, '--page-size', '10', '--limit', '12', '--raw'], candidates(25, { limited: [3] }))).json();
    assert.deepEqual(raw.rows(), rawJson.rows);
    assert.deepEqual(raw.summary().summary, rawJson.summary);
    const cut = await run([...CD, '--limit', '4', '--format', 'ndjson', '--fields', 'productId,available,unavailableBecause.0,reason'], candidates(25, { limited: [3] }));
    const full = (await run([...CD, '--limit', '4'], candidates(25, { limited: [3] }))).json().rows;
    assert.deepEqual(cut.rows(), full.map((x) => ({ productId: x.productId, available: x.available, 'unavailableBecause.0': x.unavailableBecause[0] ?? null, reason: x.reason })));
    assert.deepEqual([cut.rows()[2].productId, cut.rows()[2].available, cut.rows()[2]['unavailableBecause.0']], [cpid(3), false, 'existing-plan']);
    assert.deepEqual(cut.rows()[0], { productId: cpid(1), available: true, 'unavailableBecause.0': null, reason: null });
});

test('plan-product-candidates: an error on the second page keeps the first page\'s projected rows; a row the projection cannot read stops the run on its own page', async () => {
    const bad = candidates(25);
    const handle = bad.make;
    let listCalls = 0;
    bad.make = () => {
        const t = handle();
        const request = t.request;
        t.request = async (req) => {
            if (new URL(req.url).pathname === CAND && (listCalls += 1) === 2) return { sent: true, status: 200, text: JSON.stringify({ status_code: 3001, message: '会话缓存信息已失效', data: {} }), responseURL: req.url, signing: {} };
            return request(req);
        };
        return t;
    };
    const r = await run([...CD, '--page-size', '10', '--format', 'ndjson'], bad);
    assert.equal(r.code, 1);
    assert.match(r.err, /\[PLATFORM_ERROR\]/);
    assert.equal(r.rows().length, 10);
    assert.deepEqual([r.summary().returned, r.summary().complete, r.summary().error.code], [10, false, 'PLATFORM_ERROR']);
    assert.equal(r.summary().command, 'plan-product-candidates');
});

// ---- qianchuan uni-campaigns: several listings -------------------------------------------------------------------------------------

const ad = (id, extra = {}) => ({
    id, name: `plan ${id}`, marGoal: 1, smartBidType: 0, budget: '1230000', budgetMode: 0, ecpRoi2Goal: 2, externalActionName: 'x', adOptType: 0, adDeliveryType: 0, adDeliveryName: '投放中',
    frozenReasonType: 0, operation: { optStatusOperation: { editable: true, code: 0, msg: '' } }, createTime: '1790000000', modifyTime: '1790000000', ...extra,
});
const planAnswer = (ads, totalNum) => ({ data: { adInfos: ads, adStatsMap: {}, adGoodsMap: {}, moduleErrors: {}, sessionId: 's', pagination: { page: 1, pageSize: 10, totalNum } }, status_code: 0, message: 'success' });
function uni() {
    return platform((req) => {
        const body = JSON.parse(req.body);
        if (new URL(req.url).pathname.endsWith('/list-optional')) return planAnswer([], '0');
        if (body.uniPromShopView === 1 && body.smartBidType === 0) return planAnswer(['11', '12', '13'].map((id) => ad(id)), '3');
        if (body.uniPromShopView === 2 && body.smartBidType === 7) return planAnswer([ad('21', { smartBidType: 7 })], '1');
        return planAnswer([], '0');
    }, { eventOf: (req) => ['request', JSON.parse(req.body).uniPromShopView] });
}

test('qianchuan uni-campaigns: the four listings are told apart by `listing` on every line, and the summary names them the same way', async () => {
    const r = await run(['qianchuan', 'uni-campaigns', '--no-optional', '--format', 'ndjson', '--fields', 'id,status.switch'], uni());
    assert.equal(r.code, 0, r.err);
    const rows = r.rows();
    assert.deepEqual(rows.map((x) => [x.listing, x.id]), [
        ['推商品 › 商品自选 › 控成本投放', '11'], ['推商品 › 商品自选 › 控成本投放', '12'], ['推商品 › 商品自选 › 控成本投放', '13'], ['推商品 › 全店托管 › 放量投放', '21'],
    ]);
    assert.deepEqual(Object.keys(rows[0]), ['listing', 'id', 'status.switch']);
    assert.equal(rows[0]['status.switch'], 'on');
    const summary = r.summary();
    assert.equal(summary.listings.length, 4);
    assert.deepEqual(summary.listings.map((l) => [l.listing, l.view, l.bid, l.returned]), [
        ['推商品 › 商品自选 › 控成本投放', '商品自选', '控成本投放', 3], ['推商品 › 商品自选 › 放量投放', '商品自选', '放量投放', 0],
        ['推商品 › 全店托管 › 控成本投放', '全店托管', '控成本投放', 0], ['推商品 › 全店托管 › 放量投放', '全店托管', '放量投放', 1],
    ]);
    assert.ok(summary.listings.every((l) => !('rows' in l)));
    assert.equal(summary.complete, true);
    assert.deepEqual(summary.fields, ['id', 'status.switch']);
    const json = (await run(['qianchuan', 'uni-campaigns', '--no-optional'], uni())).json();
    assert.deepEqual(rows.map((x) => x.id), json.listings.flatMap((l) => l.rows.map((x) => x.id)));
});

test('--fields listing with --format ndjson on a command that names its listings is a usage error before anything is sent: exit 2, no transport, nothing on stdout; the JSON output may ask for it', async () => {
    for (const name of ['uni-campaigns', 'uni-live-campaigns', 'boost-plans']) {
        const fake = uni();
        const r = await run(['qianchuan', name, '--format', 'ndjson', '--fields', 'id,listing'], fake);
        assert.equal(r.code, 2, `${name}: ${r.err}`);
        assert.match(r.err, /--fields listing: with --format ndjson this command puts the name of the listing a row belongs to under "listing" on every line/);
        assert.match(r.err, /hint: .*--format json/);
        assert.equal(r.out, '');
        assert.equal(fake.box.made, 0, `${name}: no transport made`);
        assert.equal(fake.sent.length, 0);
    }
    const json = await run(['qianchuan', 'uni-campaigns', '--no-optional', '--fields', 'id,listing'], uni());
    assert.equal(json.code, 0, json.err);
    assert.deepEqual(json.json().listings[0].rows[0], { id: '11', listing: null }, 'in the JSON output `listing` is just a field a row lacks');
});

test('qianchuan uni-campaigns with one view and one bid is still one named listing; with --fields in the JSON output each listing is cut down', async () => {
    const one = await run(['qianchuan', 'uni-campaigns', '--no-optional', '--view', 'product', '--bid', 'custom', '--format', 'ndjson'], uni());
    assert.equal(one.rows().length, 3);
    assert.ok(one.rows().every((x) => x.listing === '推商品 › 商品自选 › 控成本投放'));
    const json = await run(['qianchuan', 'uni-campaigns', '--no-optional', '--fields', 'id'], uni());
    const res = json.json();
    assert.deepEqual(res.fields, ['id']);
    assert.deepEqual(res.listings[0].rows, [{ id: '11' }, { id: '12' }, { id: '13' }]);
    assert.deepEqual(res.listings[3].rows, [{ id: '21' }]);
    assert.deepEqual(res.listings[1].rows, []);
});

// ---- qianchuan material-tags: readList is behind a helper that the write commands use too ----------------------------------------------------------

const TAGS = '/ad/api/tool/v1/tag-library/get-material-tags';
function tagLibrary(total) {
    return platform((req) => {
        const q = Object.fromEntries(new URL(req.url).searchParams);
        const page = Number(q.page);
        const size = Number(q.pageSize);
        const tags = [];
        for (let n = (page - 1) * size + 1; n <= Math.min(page * size, total); n += 1) tags.push({ tagId: String(900000 + n), tagName: `测试标签${n}` });
        return { status_code: 0, message: 'success', data: { tags, total: String(total) } };
    }, { eventOf: (req) => (new URL(req.url).pathname === TAGS ? ['request', Number(new URL(req.url).searchParams.get('page'))] : ['read', new URL(req.url).pathname]) });
}

test('qianchuan material-tags: the tags are written page by page; the summary has the counts and the limit the page enforces', async () => {
    const r = await run(['qianchuan', 'material-tags', '--page-size', '2', '--format', 'ndjson', '--fields', 'tagName'], tagLibrary(5));
    assert.equal(r.code, 0, r.err);
    assert.match(kinds(r), /request write request write request write write$/);
    assert.deepEqual(r.rows(), [1, 2, 3, 4, 5].map((n) => ({ tagName: `测试标签${n}` })));
    assert.deepEqual([r.summary().total, r.summary().returned, r.summary().complete, r.summary().pages, r.summary().addDisabledAt], [5, 5, true, 3, 500]);
    const json = (await run(['qianchuan', 'material-tags', '--page-size', '2'], tagLibrary(5))).json();
    assert.deepEqual(json.rows.map((x) => x.tagName), ['测试标签1', '测试标签2', '测试标签3', '测试标签4', '测试标签5']);
});

// ---- fxg category-search: one request, rows written from the result -------------------------------------------------------------------------------

const catRow = (first, second, third, over = {}) => ({ first_cid: first, second_cid: second, third_cid: third, fourth_cid: 0, first_name: `测试一级${first}`, second_name: `测试二级${second}`, third_name: `测试三级${third}`, fourth_name: '', enable: 1, industry_status: 0, ...over });

test('fxg category-search (one request, no paging option but --limit): --fields and ndjson work on the rows of its result, in the order of the result', async () => {
    const fake = platform(() => ({ code: 0, msg: 'ok', data: [catRow(10, 101, 1013), catRow(20, 202, 2023, { industry_status: 2 }), catRow(30, 303, 3033)] }));
    const r = await run(['fxg', 'category-search', '--key', '测试', '--format', 'ndjson', '--fields', 'leafId,fullName,selectable', '--limit', '2'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    assert.deepEqual(r.rows().map((x) => [x.leafId, x.selectable]), [['1013', true], ['2023', false]]);
    assert.ok(r.rows().every((x) => Object.keys(x).join() === 'leafId,fullName,selectable'));
    assert.deepEqual([r.summary().returned, r.summary().complete, r.summary().key], [2, false, '测试']);
    const json = await run(['fxg', 'category-search', '--key', '测试', '--fields', 'leafId'], fake);
    assert.deepEqual(json.json().rows, [{ leafId: '1013' }, { leafId: '2023' }, { leafId: '3033' }]);
});

// ---- qianchuan auto-rule-targets: a command made by a factory, over the real page transport --------------------------------------------------------

test('qianchuan auto-rule-targets over the real page transport (a stub in place of Chrome): the rows are written page by page and the summary carries the transport block', async () => {
    const events = [];
    const platformPage = pageFactory(({ body }) => {
        events.push(['request', body.Page]);
        return { status_code: 0, message: 'success', data: { adList: [{ adId: `93000000000001${body.Page}` }], pagination: { totalNum: '3' } } };
    }, { csrf: 'TEST-token' });
    const out = [];
    const err = [];
    const code = await main(['qianchuan', 'auto-rule-targets', '--type', 'ad', '--page-size', '1', '--format', 'ndjson'], {
        env: {}, makeTransport: platformPage.make, stdout: healthy(out, () => events.push(['write'])), stderr: { write: (s) => err.push(s) },
    });
    assert.equal(code, 0, err.join(''));
    assert.deepEqual(events.map((e) => e[0]).join(' '), 'request write request write request write write');
    const lines = out.join('').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    assert.deepEqual(lines.slice(0, 3), [{ adId: '930000000000011' }, { adId: '930000000000012' }, { adId: '930000000000013' }]);
    const summary = lines[3]._summary;
    assert.deepEqual([summary.command, summary.total, summary.returned, summary.complete, summary.pages], ['auto-rule-targets', 3, 3, true, 3]);
    assert.equal(summary.transport.kind, 'page');
    assert.ok(summary.transport.platformRequests >= 3);
    assert.ok(summary.rowShape === 'unverified' && !('rows' in summary));
    // the same run with a wall on page 2: the error summary carries the transport block as well, and the exit code is 76
    let asked = 0;
    const walled = pageFactory(({ body }) => (++asked === 2 ? { __raw: { sent: true, status: 429, responseURL: 'x', contentType: 'text/html', text: '', headerNames: [] } } : { status_code: 0, message: 'success', data: { adList: [{ adId: `93000000000001${body.Page}` }], pagination: { totalNum: '3' } } }), { csrf: 'TEST-token' });
    const out2 = [];
    const err2 = [];
    const code2 = await main(['qianchuan', 'auto-rule-targets', '--type', 'ad', '--page-size', '1', '--format', 'ndjson'], {
        env: {}, makeTransport: walled.make, stdout: healthy(out2), stderr: { write: (s) => err2.push(s) },
    });
    assert.equal(code2, 76, err2.join(''));
    const lines2 = out2.join('').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    assert.equal(lines2.length, 2);
    assert.equal(lines2[1]._summary.error.exitCode, 76);
    assert.equal(lines2[1]._summary.transport.kind, 'page');
});

// ---- buyin crm-followers: the has_more reader ----------------------------------------------------------------------------------------------------

function followers(pagesCount) {
    return platform((req) => {
        const url = new URL(req.url);
        const page = Number(url.searchParams.get('page') ?? url.searchParams.get('page_no') ?? 1);
        const list = [1, 2].map((i) => ({ id: String((page - 1) * 2 + i), name: `测试跟进人${(page - 1) * 2 + i}`, job_title: `职位${i}` }));
        return { st: 0, code: 0, msg: '', data: { followers: list, has_more: page < pagesCount, page } };
    }, { eventOf: (req) => { const url = new URL(req.url); return ['request', Number(url.searchParams.get('page') ?? url.searchParams.get('page_no') ?? 1)]; } });
}

test('buyin crm-followers (the has_more reader): the rows are written page by page; the same rows as the JSON output; --names and --raw as ever', async () => {
    const nd = await run(['buyin', 'crm-followers', '--format', 'ndjson'], followers(3));
    assert.equal(nd.code, 0, nd.err);
    assert.match(kinds(nd), /^request write request write request write write$/);
    assert.deepEqual(nd.rows().map((x) => x.id), ['1', '2', '3', '4', '5', '6']);
    assert.deepEqual(nd.rows()[0], { id: '1', jobTitle: '职位1' });
    assert.equal(nd.summary().complete, true);
    const json = (await run(['buyin', 'crm-followers'], followers(3))).json();
    assert.deepEqual(nd.rows(), json.rows);
    const names = await run(['buyin', 'crm-followers', '--names', '--limit', '1', '--format', 'ndjson', '--fields', 'id,name'], followers(3));
    assert.deepEqual(names.rows(), [{ id: '1', name: '测试跟进人1' }]);
    assert.equal(names.summary().returned, 1);
    assert.equal(names.summary().complete, false);
    const raw = await run(['buyin', 'crm-followers', '--raw', '--limit', '2', '--format', 'ndjson', '--fields', 'id,job_title'], followers(3));
    assert.deepEqual(raw.rows(), [{ id: '1', job_title: '职位1' }, { id: '2', job_title: '职位2' }]);
});

// ---- compass refund: the rows are a listing nested under `reasons`, beside a table of stages that is no listing --------------------------------------------

const stageCard = (name, amt) => ({ compass_general_multi_index_card_value: { data: [{
    refund_stage_name: { index_value: { value: { unit: 1, value_str: name } } },
    refund_amt: { index_value: { value: { unit: 3, value: amt }, value_ratio: { unit: 4, value: 0.5 }, out_period_ratio: { unit: 4, value: -0.1 } } },
    refund_cnt: { index_value: { value: { unit: 5, value: 2 } } },
}] } });
function refund(total = 5) {
    return platform((req) => {
        const p = new URL(req.url).pathname;
        const q = Object.fromEntries(new URL(req.url).searchParams);
        if (p.endsWith('/analyse')) return { st: 0, msg: '', data: { module_data: { total_refund: stageCard('全部', 200) } } };
        if (p.endsWith('/code_map_name')) return { st: 0, msg: '', refund_code_map_name: { user_problem: '用户原因', other: '其他' } };
        const page = Number(q.page_no);
        const size = Number(q.page_size);
        const data = [];
        for (let n = (page - 1) * size + 1; n <= Math.min(page * size, total); n += 1) {
            data.push({ cell_info: { refund_reason: { value: { unit: 1, value_str: n % 2 ? 'user_problem' : 'other' } }, refund_amt: { index_values: { value: { unit: 3, value: 100 * n } } } }, children: [{}, {}] });
        }
        return { st: 0, msg: '', data: { module_data: { refund_reason_detail_table: { compass_general_table_value: { data, page_result: { page_no: page, page_size: size, total } } } } } };
    }, { eventOf: (req) => (new URL(req.url).pathname.endsWith('/reason_compose_list') ? ['request', Number(new URL(req.url).searchParams.get('page_no'))] : ['read', new URL(req.url).pathname]) });
}

test('compass refund: the rows of the nested `reasons` listing are the lines; the stages and the counts stay in the summary, `reasons` without its rows', async () => {
    const nd = await run(['compass', 'refund', '--date', '2026-09-20', '--page-size', '2', '--max-pages', '3', '--format', 'ndjson', '--fields', 'reasonName,subReasons'], refund());
    assert.equal(nd.code, 0, nd.err);
    assert.match(kinds(nd), /read read request write request write request write write$/);
    assert.deepEqual(nd.rows().map((x) => x.reasonName), ['用户原因', '其他', '用户原因', '其他', '用户原因']);
    assert.deepEqual(nd.rows()[0], { reasonName: '用户原因', subReasons: 2 });
    const summary = nd.summary();
    assert.deepEqual(summary.reasons, { total: 5, returned: 5, complete: true, pages: 3 });
    assert.equal(summary.stages[0].name, '全部');
    assert.ok(summary.missingStages.length > 0);
    assert.deepEqual(summary.fields, ['reasonName', 'subReasons']);
    const full = (await run(['compass', 'refund', '--date', '2026-09-20', '--page-size', '2', '--max-pages', '3'], refund())).json();
    assert.deepEqual(nd.rows(), full.reasons.rows.map((x) => ({ reasonName: x.reasonName, subReasons: x.subReasons })));
    const json = await run(['compass', 'refund', '--date', '2026-09-20', '--page-size', '2', '--max-pages', '3', '--fields', 'reasonName'], refund());
    assert.deepEqual(json.json().reasons.rows.map((x) => x.reasonName), ['用户原因', '其他', '用户原因', '其他', '用户原因']);
    assert.deepEqual(json.json().stages, full.stages, 'a table of stages is not a listing of rows and is not cut down');
});

// ---- commands of their own: rows through readList, no wiring, rows changed afterwards --------------------------------------------------

const box = () => ({ made: 0, closed: 0 });
const OPTIONS = { ...LIST_OPTIONS, out: { type: 'string' } };
const items = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => ({ id: String(from + i), label: `项${from + i}`, nested: { v: from + i } }));
/** A list command as the real ones are made: listOptions, readList, `...list` into the result. `change` (optional) lets a test play a command that shapes its rows after readList. */
const listCommand = ({ total = 7, pageSize = 3, failAt = null, change = null, project = null } = {}) => ({
    options: OPTIONS,
    help: `dy fxg probe — a probe (read only)\n\n${LIST_HELP}`,
    async run(opts) {
        const paging = listOptions(opts, { defaultPageSize: pageSize, maxPageSize: 100 });
        const list = await readList({
            name: 'probe', ...paging, firstPage: 1,
            readPage: async (page, size) => {
                if (failAt === page) throw new DyError('PLATFORM_ERROR', `probe page ${page}: refused`);
                return { list: items((page - 1) * size + 1, Math.min(page * size, total)).filter((x) => Number(x.id) <= total), total };
            },
            rowKey: (r) => r.id,
            project: opts.raw ? null : project,
        });
        return { result: { site: 'fxg', command: 'probe', ...list, ...(change ? { rows: change(list.rows) } : {}) } };
    },
});
const runOwn = (argv, command) => run(['fxg', 'probe', ...argv], null, { commands: { fxg: { probe: command } } });

test('a command made the usual way (listOptions, readList, ...list) gets the streaming without a line of its own — one write for each page, the summary last', async () => {
    const writes = [];
    const stdout = healthy(writes);
    const r = await run(['fxg', 'probe', '--format', 'ndjson'], null, { commands: { fxg: { probe: listCommand() } }, stdout });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(writes.map(linesIn), [3, 3, 1, 1]);
    const lines = writes.join('').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    assert.deepEqual(lines.slice(0, 7).map((l) => l.id), ['1', '2', '3', '4', '5', '6', '7']);
    assert.deepEqual(lines.at(-1), { _summary: { site: 'fxg', command: 'probe', total: 7, returned: 7, complete: true, pages: 3 } });
});

test('a command\'s own projection (the `project` of readList) is what is written, called once for each row; --raw turns it off as it does for the JSON output', async () => {
    const seen = [];
    const command = listCommand({ project: (row) => { seen.push(row.id); return { id: row.id, twice: Number(row.id) * 2 }; } });
    const r = await runOwn(['--format', 'ndjson', '--fields', 'twice'], command);
    assert.deepEqual(r.rows().map((x) => x.twice), [2, 4, 6, 8, 10, 12, 14]);
    assert.deepEqual(seen, ['1', '2', '3', '4', '5', '6', '7'], 'once for each row');
    seen.length = 0;
    const json = await runOwn([], command);
    assert.deepEqual(seen, ['1', '2', '3', '4', '5', '6', '7']);
    assert.deepEqual(json.json().rows[0], { id: '1', twice: 2 });
    seen.length = 0;
    const raw = await runOwn(['--raw', '--format', 'ndjson', '--fields', 'label,nested.v'], command);
    assert.deepEqual(seen, [], 'no projection with --raw');
    assert.deepEqual(raw.rows()[1], { label: '项2', 'nested.v': 2 });
});

test('an error on page 2 of such a command: page 1\'s rows, then a summary with the error — and a command that does not name its error as a DyError is INTERNAL', async () => {
    const r = await runOwn(['--format', 'ndjson'], listCommand({ failAt: 2 }));
    assert.equal(r.code, 1);
    assert.equal(r.rows().length, 3);
    assert.deepEqual(r.summary(), { site: 'fxg', command: 'probe', complete: false, returned: 3, error: { code: 'PLATFORM_ERROR', message: 'probe page 2: refused', exitCode: 1 } });
    const crash = { options: OPTIONS, help: 'dy fxg crash — x (read only)\n', async run() { throw new TypeError('something broke'); } };
    const c = await run(['fxg', 'crash', '--format', 'ndjson'], null, { commands: { fxg: { crash } } });
    assert.equal(c.code, 1);
    assert.match(c.err, /\[INTERNAL\]/);
    assert.deepEqual(c.summary().error, { code: 'INTERNAL', message: 'something broke', exitCode: 1 });
});

test('a value JSON cannot carry (a BigInt that a projection made) is replaced in the line, as it is in the JSON output — the run does not die on it', async () => {
    const command = listCommand({ project: (row) => ({ id: row.id, big: BigInt(row.id) * 10n }) });
    const nd = await runOwn(['--format', 'ndjson', '--limit', '3'], command);
    assert.equal(nd.code, 0, nd.err);
    assert.deepEqual(nd.rows(), [{ id: '1', big: '10' }, { id: '2', big: '20' }, { id: '3', big: '30' }]);
    const json = await runOwn(['--limit', '3'], command);
    assert.equal(json.code, 0, json.err);
    assert.deepEqual(json.json().rows, nd.rows());
});

test('a crash of the command (not a DyError) after pages were written: [INTERNAL] on stderr, then the note that those rows were returned, the summary says INTERNAL — exit 1', async () => {
    const crash = {
        options: OPTIONS, help: 'dy fxg crashing — x (read only)\n',
        async run(opts) {
            const paging = listOptions(opts, { defaultPageSize: 3, maxPageSize: 100 });
            await readList({ name: 'probe', ...paging, readPage: async (page) => { if (page === 2) throw new TypeError('something broke'); return { list: items(1, 3), total: 9 }; }, rowKey: (r) => r.id });
            return { result: {} };
        },
    };
    const r = await run(['fxg', 'crashing', '--format', 'ndjson'], null, { commands: { fxg: { crashing: crash } } });
    assert.equal(r.code, 1);
    const lines = r.err.split('\n');
    const at = lines.findIndex((l) => l.startsWith('[INTERNAL] TypeError: something broke'));
    assert.ok(at >= 0, r.err);
    assert.ok(lines.some((l) => l === 'note: --format ndjson: 3 rows were already returned (written to stdout) before this error — rows of the listing, not all of it; the last line is a summary with complete: false and the error'), r.err);
    assert.equal(r.summary().error.code, 'INTERNAL');
});

test('a command that has a `--format` or `--fields` of its own (not the shared option) keeps it: the list output does not take it over', async () => {
    const own = {
        options: { format: { type: 'string' }, fields: { type: 'string' }, out: { type: 'string' } }, help: 'dy fxg own — x (read only)\n',
        async run(opts) { return { result: { site: 'fxg', command: 'own', format: opts.format ?? null, fields: opts.fields ?? null, rows: [{ a: 1, b: 2 }] } }; },
    };
    const r = await run(['fxg', 'own', '--format', 'xml', '--fields', 'a..b'], null, { commands: { fxg: { own } } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json(), { site: 'fxg', command: 'own', format: 'xml', fields: 'a..b', rows: [{ a: 1, b: 2 }] });
    const nd = await run(['fxg', 'own', '--format', 'ndjson'], null, { commands: { fxg: { own } } });
    assert.equal(nd.json().format, 'ndjson', 'printed as one JSON result, not as lines');
});

test('a usage error of the command itself (exit 2) writes no summary and no file', async () => {
    const d = dir();
    const file = path.join(d, 'o.ndjson');
    const refuses = { options: OPTIONS, help: 'dy fxg refuses — x (read only)\n', async run() { throw new DyError('USAGE', 'nothing to do', { exitCode: 2 }); } };
    const r = await run(['fxg', 'refuses', '--format', 'ndjson', '--out', file], null, { commands: { fxg: { refuses } } });
    assert.equal(r.code, 2);
    assert.equal(fs.existsSync(file), false);
    const s = await run(['fxg', 'refuses', '--format', 'ndjson'], null, { commands: { fxg: { refuses } } });
    assert.equal(s.out, '');
});

test('a command that does not stream (its rows are in its result, nothing was read through readList with the paging): the rows are written from the result, then the summary', async () => {
    const plain = {
        options: OPTIONS, help: 'dy fxg plain — x (read only)\n',
        async run() { return { result: { site: 'fxg', command: 'plain', total: 2, returned: 2, complete: true, rows: items(1, 2) } }; },
    };
    const r = await run(['fxg', 'plain', '--format', 'ndjson', '--fields', 'id,nested.v'], null, { commands: { fxg: { plain } } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.lines(), [{ id: '1', 'nested.v': 1 }, { id: '2', 'nested.v': 2 }, { _summary: { site: 'fxg', command: 'plain', fields: ['id', 'nested.v'], total: 2, returned: 2, complete: true } }]);
    const json = await run(['fxg', 'plain', '--fields', 'id'], null, { commands: { fxg: { plain } } });
    assert.deepEqual(json.json().rows, [{ id: '1' }, { id: '2' }]);
    assert.deepEqual(json.json().fields, ['id']);
});

test('a command that changes its rows after readList cannot be streamed truthfully: the lines are the rows readList had, the result holds others — said on stderr and in the summary, never hidden', async () => {
    const command = listCommand({ change: (rows) => rows.map((r) => ({ ...r, changed: true })) });
    const r = await runOwn(['--format', 'ndjson'], command);
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, /\[NDJSON_ROWS_NOT_IN_RESULT\] probe: the rows written are not the rows the command's result holds/);
    assert.deepEqual(r.summary().streamedRowsNotInResult, ['probe']);
    assert.ok(r.rows().some((x) => x.changed === true), 'the rows of the result are written too, so nothing is lost');
    const json = await runOwn(['--fields', 'id'], command);
    assert.deepEqual(json.json().rows[0], { id: '1' }, 'the JSON output has no such problem');
});

test('a stdout whose reader went away ends the read at the page whose lines it refused: OUTPUT_CLOSED (exit 1), no summary can be written, and the platform is not asked for the page after it', async () => {
    const fake = productList({ total: 40 });
    let writes = 0;
    const stdout = {
        write: (text, callback) => {
            writes += 1;
            // the reader takes the lines of page 1 and is gone when the lines of page 2 are written: the pipe says so a moment later, as a pipe does
            setImmediate(callback, writes >= 2 ? Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }) : null);
            return true;
        },
    };
    const r = await run([...PL, '--all', ...ONE, '--format', 'ndjson'], fake, { stdout });
    assert.equal(r.code, 1);
    assert.match(r.err, /\[OUTPUT_CLOSED\] stdout was closed by its reader \(EPIPE\); the read stopped after 10 rows/);
    assert.equal(fake.sent.length, 3, 'the date configuration, page 1 and page 2 were asked for — page 2\'s lines are the ones the pipe refused — and page 3 was not');
    assert.equal(writes, 2, 'the summary was not even tried: the reader is gone');
    assert.doesNotMatch(r.err, /already returned/, 'the error says how many rows in its own words: nothing to add');
});

test('the next page is asked for only when the lines of the page before it have left: a reader that has not read holds the read back, and it goes on as the reader reads', async () => {
    const fake = productList({ total: 40 });
    const held = [];
    const stdout = { write: (text, callback) => { held.push(callback); return true; } };
    let done = false;
    const running = run([...PL, '--all', ...ONE, '--format', 'ndjson'], fake, { stdout }).then((r) => { done = true; return r; });
    const turns = async (n) => { for (let i = 0; i < n; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
    await turns(20);
    assert.equal(fake.sent.length, 2, 'the date configuration and page 1 are in, the lines of page 1 are on their way, and nothing more is asked for');
    assert.equal(held.length, 1);
    held.shift()(null);
    await turns(20);
    assert.equal(fake.sent.length, 3, 'they left: page 2');
    while (!done) { while (held.length) held.shift()(null); await turns(1); }
    const r = await running;
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 5, 'the date configuration and the four pages');
});

test('a file that cannot be written once the run is going: OUT_WRITE_FAILED (exit 1), nothing printed on stdout, the read stops', async () => {
    const d = dir();
    const sub = path.join(d, 'gone');
    fs.mkdirSync(sub);
    const file = path.join(sub, 'p.ndjson');
    const fake = productList();
    const make = fake.make;
    fake.make = () => {
        const t = make();
        const request = t.request;
        t.request = async (req) => { fs.rmSync(sub, { recursive: true, force: true }); return request(req); };
        return t;
    };
    const r = await run([...PL, '--all', '--format', 'ndjson', '--out', file], fake);
    assert.equal(r.code, 1);
    assert.match(r.err, /\[OUT_WRITE_FAILED\] could not write --out .*p\.ndjson \(ENOENT\)/);
    assert.equal(r.out, '');
    assert.equal(fake.sent.length, 2, 'the date configuration and page 1, whose lines could not be written: no page 2');
});

// ---- --out and a run that fails before its first line --------------------------------------------------------------------------------------------

test('--out with ndjson and a run that fails before its first line (the first page refused, the login gone): the earlier file is as it was — error on stderr and in the exit code only', async () => {
    const d = dir();
    const file = path.join(d, 'yesterday.ndjson');
    fs.writeFileSync(file, 'yesterday\'s lines\n');
    fs.chmodSync(file, 0o640);
    const refused = await run([...PL, '--all', '--format', 'ndjson', '--out', file], productList({ failFrom: 1 }));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /\[PLATFORM_ERROR\].*商品列表 page 1.*测试错误/);
    assert.equal(refused.out, '');
    assert.equal(fs.readFileSync(file, 'utf8'), 'yesterday\'s lines\n');
    assert.equal(mode(file), 0o640);
    const login = await run([...PL, '--format', 'ndjson', '--out', file], platform((req) => (isRange(req) ? configAnswer() : { code: 10008, msg: '登录信息已失效，请重新登录~' })));
    assert.equal(login.code, 77);
    assert.equal(fs.readFileSync(file, 'utf8'), 'yesterday\'s lines\n');
    const gone = await run([...PL, '--format', 'ndjson', '--out', file], platform(() => ({ code: 10008, msg: '登录信息已失效，请重新登录~' })));
    assert.equal(gone.code, 77, 'the login gone at the date configuration, before page 1: the same');
    assert.equal(fs.readFileSync(file, 'utf8'), 'yesterday\'s lines\n');
    const missing = path.join(d, 'never.ndjson');
    await run([...PL, '--all', '--format', 'ndjson', '--out', missing], productList({ failFrom: 1 }));
    assert.equal(fs.existsSync(missing), false, 'a file that was not there is not made for an error');
    const json = await run([...PL, '--all', '--out', file], productList({ failFrom: 1 }));
    assert.equal(json.code, 1);
    assert.equal(fs.readFileSync(file, 'utf8'), 'yesterday\'s lines\n', 'the JSON output leaves it alone too — the two outputs agree');
});

// ---- a signal ---------------------------------------------------------------------------------------------------------------------------------

/** The product list, with the answer to page `held` kept back until the test lets it go: `arrived` settles when that page has been asked for. */
function productListHeld({ total = 40, held = 2 } = {}) {
    const fake = productList({ total });
    const make = fake.make;
    let release;
    let reached;
    const gate = new Promise((resolve) => { release = resolve; });
    const arrived = new Promise((resolve) => { reached = resolve; });
    fake.make = () => {
        const t = make();
        const request = t.request;
        t.request = async (req) => {
            const out = await request(req);
            if (Number(new URL(req.url).searchParams.get('page_no')) === held) { reached(); await gate; }
            return out;
        };
        return t;
    };
    return Object.assign(fake, { arrived, release });
}
/** The registry of interrupt hooks `main` takes when it is given one (io.onInterrupt): what was registered, and whether it was let go. */
function hookRegistry() {
    const entries = [];
    return { entries, onInterrupt: (fn) => { const entry = { fn, off: false }; entries.push(entry); return () => { entry.off = true; }; } };
}

test('a --format ndjson run takes an interrupt hook for as long as it runs and lets it go at the end, whatever the end was; a JSON run, a usage error and --help take none', async () => {
    const reg = hookRegistry();
    const extra = { onInterrupt: reg.onInterrupt };
    await run([...PL, '--all'], productList({ total: 12 }), { extra });
    await run([...PL, '--all', '--fields', 'productId'], productList({ total: 12 }), { extra });
    await run([...PL, '--format', 'xml'], productList(), { extra });
    await run([...PL, '--format', 'ndjson', '--out', path.join(dir(), 'missing', 'o.ndjson')], productList(), { extra });
    await run([...PL, '--help'], null, { extra });
    assert.equal(reg.entries.length, 0);
    await run([...PL, '--all', '--format', 'ndjson'], productList({ total: 12 }), { extra });
    assert.deepEqual(reg.entries.map((e) => e.off), [true], 'taken, and let go when the run was over');
    await run([...PL, '--all', '--format', 'ndjson'], productList({ failFrom: 2 }), { extra });
    assert.deepEqual(reg.entries.map((e) => e.off), [true, true], 'let go after an error as well');
});

test('a signal in the middle of a --format ndjson run: the hook closes the lines with a summary (INTERRUPTED, 130), the page that was in flight is not written after it, and the platform is not asked for more', async () => {
    const reg = hookRegistry();
    const fake = productListHeld({ total: 40, held: 2 });
    const made = fake.make;
    fake.make = () => Object.assign(made(), { describe: () => ({ kind: 'page', stand: 'in' }) });
    const running = run([...PL, '--all', ...ONE, '--format', 'ndjson', '--fields', 'productId'], fake, { extra: { onInterrupt: reg.onInterrupt } });
    await fake.arrived; // page 1 is out; page 2 has been asked for and its answer is held back
    assert.equal(reg.entries.length, 1);
    await reg.entries[0].fn({ write: () => {} }); // the signal: bin/dy.mjs runs the hooks, then exits
    fake.release(); // the answer comes in while the process waits to exit
    const r = await running;
    assert.equal(r.code, 130);
    assert.match(r.err, /\[INTERRUPTED\]/);
    const lines = r.lines();
    assert.equal(lines.length, 11, 'the ten rows of page 1 and the summary — not the rows of page 2');
    assert.deepEqual(Object.keys(lines.at(-1)), ['_summary']);
    assert.deepEqual([lines.at(-1)._summary.complete, lines.at(-1)._summary.returned, lines.at(-1)._summary.fields], [false, 10, ['productId']]);
    assert.deepEqual([lines.at(-1)._summary.error.code, lines.at(-1)._summary.error.exitCode], ['INTERRUPTED', 130]);
    assert.deepEqual([lines.at(-1)._summary.site, lines.at(-1)._summary.command], ['compass', 'product-list'], 'the summary of a signal says which command it was, like any other');
    assert.deepEqual(lines.at(-1)._summary.transport, { kind: 'page', stand: 'in' }, 'and how its requests travelled');
    assert.equal(lines.filter((l) => '_summary' in l).length, 1, 'one summary, however the run ended');
    assert.equal(fake.sent.length, 3, 'page 3 was not asked for after the signal (the date configuration, page 1, page 2)');
    assert.equal(reg.entries[0].off, true);
});

test('a signal during a run that writes --out and has written no line yet: the earlier file is left as it was and the page that comes in later does not make a new one', async () => {
    const d = dir();
    const file = path.join(d, 'yesterday.ndjson');
    fs.writeFileSync(file, 'yesterday\'s lines\n');
    const reg = hookRegistry();
    const fake = productListHeld({ total: 40, held: 1 });
    const running = run([...PL, '--all', '--format', 'ndjson', '--out', file], fake, { extra: { onInterrupt: reg.onInterrupt } });
    await fake.arrived;
    await reg.entries[0].fn({ write: () => {} });
    fake.release();
    const r = await running;
    assert.equal(r.code, 130);
    assert.equal(fs.readFileSync(file, 'utf8'), 'yesterday\'s lines\n');
    assert.equal(fake.sent.length, 2, 'the date configuration and page 1');
});
