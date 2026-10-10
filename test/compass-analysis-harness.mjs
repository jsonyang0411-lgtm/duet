import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import { fakeFetch, run as runHttpMain, sessionAt } from './http-helpers.mjs';
import {
    LATEST_EARLY, LATEST_YESTERDAY, assertConfigRequest, configFailures, datesOfQuery, dataCalls, expectedConfigRequest, isConfig, pickerConfig, withPickerConfig, withPickerFetch,
} from './compass-picker-fixtures.mjs';

// The stand-in platform and the shared test matrix of the 罗盘 analysis read commands (compass-video, compass-marketing, compass-service-detail,
// compass-crowd, compass-talent …). Not a test file (no ".test." in the name), so node --test test/*.test.mjs does not run it. Every number and
// text used with it is made up; the answer shapes are the ones the 2026-09-28 page captures showed.
//
// A command's test file builds its fixtures (an answer for a list of rows, a row) and calls listMatrix() / readMatrix(), which define the
// tests every command gets: the request the page sends, the projection, the legitimately empty answer, every contract violation being
// SCHEMA_MISMATCH (never "no data"), the platform's own error and a login answer, paging, usage errors that send nothing, --raw, and one run
// over HTTP (the same request through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request). Every run also checks the
// lifecycle: what a run opens it closes, and a usage error opens nothing.
//
// A command that reads its page's date picker first (cfg.picker: { biz, path }, or { endpoint: 'date_range_v3', sceneKey } / { endpoint: 'live_rank/data_range', biz, path } for a page whose picker asks
// a sibling of data_range_v2; the spec's `picker`; src/commands/compass/picker-window.mjs) gets the configuration answered by the stand-in platform
// (compass-picker-fixtures.mjs): the configuration requests do not reach `fake.sent`, which keeps the command's own requests, so the tests written before the conversion keep their indexes;
// `fake.order` lists every request, configuration first, and `fake.configs` the configuration requests. The matrices then add the tests every such command gets: the configuration is read first,
// alone and once; with a last day with data two days before today the window, the requests, the result and ONE note follow it; with yesterday it is the usual window and silent; and every
// configuration that cannot be read ends the run before any data request. A fake made by fakeTransport(handler, { picker: true }) outside a matrix does the same.

/** 2026-09-29 10:00 Beijing time: the 近7天 window is 2026-09-22 … 2026-09-28, the 近30天 window 2026-08-30 … 2026-09-28. */
export const NOW = () => Date.parse('2026-09-29T10:00:00+08:00');

export function fakeTransport(handler, { picker = false } = {}) {
    const sent = [];
    const box = { made: 0, closed: 0 };
    const fake = {
        sent, box,
        make: () => {
            box.made += 1;
            return {
                async request(req) {
                    sent.push(req);
                    const out = handler(req, sent.length);
                    return { sent: true, status: 200, text: typeof out === 'string' ? out : JSON.stringify(out), responseURL: req.url, signing: {} };
                },
                async evaluate() { return {}; },
                close() { box.closed += 1; },
            };
        },
    };
    // picker: true answers the date configuration a converted command reads first (the usual one: its last day with data is yesterday of NOW); { config, status } answers another
    return picker ? withPickerConfig(fake, picker === true ? {} : picker) : fake;
}

/** Runs one command through the real dispatch (the `commands` test hook), checking the lifecycle every time. */
export async function run(argv, fake, commands) {
    const out = [];
    const err = [];
    // a handler of the stand-in can read what the run has written to stderr so far - the point of fake.stderrNow(): "the note is there when the data request is made"
    if (fake) fake.stderrNow = () => err.join('');
    const madeBefore = fake?.box.made ?? 0;
    const code = await main(argv, { stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: fake?.make, commands, now: NOW });
    if (fake) {
        const label = argv.slice(1).join(' ');
        assert.equal(fake.box.closed, fake.box.made, `every transport a run opens is closed again (${label})`);
        if (code === 2) assert.equal(fake.box.made, madeBefore, `a usage error opens no transport (${label})`);
    }
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}

export const query = (req) => Object.fromEntries(new URL(req.url).searchParams);

/** The JSON body of a recorded POST request. */
export const bodyOf = (req) => JSON.parse(req.body);
/** The value of a recorded request's header, by name (case-insensitive), or undefined. */
export const headerOf = (req, name) => req.headers.find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1];
/** A fetch handler that answers the HTTP transport's anti-forgery token step (the HEAD a POST is preceded by) and hands every other request to `handler`. */
export const withToken = (handler) => (call) => (call.url.pathname === '/getSecsdkCsrfToken'
    ? new Response(null, { status: 200, headers: { 'x-ware-csrf-token': '0,FAKE-TOKEN,86400' } }) : handler(call));
/** What a POST read must send: the method, the body, and EXACTLY the headers the captured requests carry (a name not listed must not be sent). */
export function assertPostRequest(req, { path, body, headers }) {
    assert.equal(req.method, 'POST');
    assert.equal(new URL(req.url).pathname, path);
    assert.deepEqual(bodyOf(req), body);
    assert.deepEqual(Object.fromEntries(req.headers.map(([k, v]) => [k.toLowerCase(), v])), Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])));
}

// ---- answer builders ----------------------------------------------------------------------------------------------------------

/** { unit, value } (or { unit } when value is undefined). */
export const cell = (unit, value) => (value === undefined ? { unit } : { unit, value });

/**
 * A metric cell (cell_type 2). `value` is a { unit, value } cell; the optional parts: `last` (a cell), `ratio` (a cell), `share` (a cell),
 * `benchmark` (a cell), `extra` (an extra_value object).
 */
export function metricCell(value, { last, ratio, share, benchmark, extra } = {}) {
    const iv = { value };
    if (last !== undefined) iv.last_value = last;
    if (ratio !== undefined) iv.out_period_ratio = ratio;
    if (share !== undefined) iv.value_ratio = share;
    if (benchmark !== undefined) iv.benchmark = benchmark;
    if (extra !== undefined) iv.extra_value = extra;
    return { cell_type: 2, index_values: iv };
}

/** A text cell (cell_type 1). */
export const textCell = (s) => ({ cell_type: 1, value: { unit: 1, value_str: s } });
/** A plain number cell (cell_type 1). */
export const numberCell = (unit, value) => ({ cell_type: 1, value: cell(unit, value) });

/** A table answer: data.module_data.<moduleKey>.compass_general_table_value with rows and (unless `pageResult` is false) page_result. */
export function tableAnswer(moduleKey, rows, { total = rows.length, page = 1, pageSize = 10, pageResult = true, dataType = 100 } = {}) {
    const table = { basic_meta: [], data: rows, meta: [] };
    if (pageResult) table.page_result = { page_no: page, page_size: pageSize, total };
    return { st: 0, msg: '', data: { module_data: { [moduleKey]: { compass_general_table_value: table, data_type: dataType } } } };
}

/** The holders of a table answer for listMatrix: rows in data.module_data.<moduleKey>.compass_general_table_value.data, total in its page_result. */
export function tableHolders(moduleKey) {
    const table = (a) => a.data.module_data[moduleKey].compass_general_table_value;
    return { listHolder: table, listKey: 'data', totalHolder: (a, parent) => (parent ? table(a) : table(a).page_result) };
}

/** The holders of a flat answer (rows at the top level, page_result beside them) for listMatrix. */
export const flatHolders = { listHolder: (a) => a, listKey: 'data', totalHolder: (a, parent) => (parent ? a : a.page_result), flat: true };

/** A flat value cell (the promise pages): cell_info.<name> = { <name>_value: { cell_type, value: { unit, value } } }. */
export const flatCell = (name, unit, value) => ({ [name]: { [`${name}_value`]: { cell_type: 1, value: cell(unit, value) } } });
/** A flat text cell. */
export const flatTextCell = (name, text) => ({ [name]: { [`${name}_value`]: { cell_type: 1, value: { unit: 1, value_str: text } } } });
/** A flat metric cell: cell_info.<name> = { <name>_index_values: { cell_type: 2, index_values } }. */
export const flatMetricCell = (name, indexValues) => ({ [name]: { [`${name}_index_values`]: { cell_type: 2, children: [], index_values: indexValues } } });
/** A flat list answer with its meta (the column names) and page_result. */
export const flatAnswer = (rows, columns, { total = rows.length, page = 1, pageSize = 10, extra = {} } = {}) => ({
    st: 0, msg: '', data: rows, meta: columns.map((c) => ({ index_name: c, index_display: `标签${c}`, index_tip: '' })), page_result: { page_no: page, page_size: pageSize, total }, ...extra,
});

/** A deep copy, changed by `fn`. */
export function damaged(answer, fn) {
    const copy = JSON.parse(JSON.stringify(answer));
    fn(copy);
    return copy;
}

// ---- commands that read their page's date picker first (cfg.picker) ----------------------------------------------------------------

/** The fetch handler of a matrix run over HTTP: the POST reads' anti-forgery token step and, for a command with a picker, its page's date configuration. */
function httpWrap(cfg) {
    return (handler) => {
        const h = cfg.post ? withToken(handler) : handler;
        return cfg.picker ? withPickerFetch(h) : h;
    };
}

/** The calls of a fakeFetch that the command's own requests made: for a command with a picker the configuration's are set apart. */
const dataOnly = (cfg, f) => (cfg.picker ? dataCalls(f) : f.calls);

/** Over HTTP the configuration is read once and first, as a GET in the picker's form - its endpoint's path and query, and the headers that endpoint's captured request carried (over HTTP only the shop_product_list picker's read was seen live, once: 02:56 on 2026-10-10). */
function assertConfigCall(f, picker) {
    const configs = f.calls.filter(isConfig);
    assert.equal(configs.length, 1, 'the configuration is read once');
    assert.equal(isConfig(f.calls[0]), true, 'and first');
    const want = expectedConfigRequest(picker);
    assert.equal(configs[0].method, 'GET');
    const url = new URL(configs[0].url);
    assert.equal(url.pathname, want.path);
    assert.deepEqual([...url.searchParams], want.query);
    const sent = Object.fromEntries(Object.entries(configs[0].headers).map(([k, v]) => [k.toLowerCase(), v]));
    for (const [name, value] of want.headers) assert.equal(sent[name.toLowerCase()], value, `the header ${name}`);
}

const WINDOW_NAMES = { last7: '近7天', last30: '近30天', yesterday: '近1天' };

/**
 * The tests every command with cfg.picker gets (the matrices call this): the date configuration is read first, alone and once, in the picker's form; with a last day with data two days before
 * today the window, the requests, the result and ONE note follow it (not yesterday); with yesterday the window is the usual one and the run is silent; every configuration that cannot be read
 * ends the run before any data request. `cfg.picker` is { biz, path } (or names another endpoint: see the header); `cfg.pickerLabel` the words that lead the data request's errors (optional: any); `cfg.window` the kind ('last7' by default);
 * `cfg.datesOf(req)` → { begin, end } as Beijing days — where the command's request carries its dates (default: the query's begin_date / end_date; a POST body or a command that sends a time
 * has to say). `go(argv, fake)` runs the command, `fakeOf(handler, picker)` makes a fake that answers the configuration, `ok` answers the command's own request(s) well.
 */
function pickerTests(cfg, name, { go, fakeOf, ok }) {
    const datesOf = cfg.datesOf ?? datesOfQuery;
    const windowName = WINDOW_NAMES[cfg.window ?? 'last7'];

    test(`${name}: the date configuration is the first request of a run, read alone and once, in the picker's form; the page's own request follows`, async () => {
        const fake = fakeOf(ok);
        const r = await go([], fake);
        assert.equal(r.code, 0, r.err);
        assert.equal(fake.configs.length, 1, 'one read of the configuration');
        assert.equal(isConfig(fake.order[0]), true, 'and it is the first request');
        assertConfigRequest(fake.order[0], cfg.picker);
        assert.ok(fake.order.length >= 2 && fake.order.slice(1).every((req) => !isConfig(req)), 'the configuration, then the command\'s own requests');
        assert.equal(fake.sent.length, fake.order.length - 1);
    });

    test(`${name}: a last day with data two days before today ends the window there — the requests carry it (not yesterday), the result and ONE note say so`, async () => {
        const fake = fakeOf(ok, { config: pickerConfig({ latest: LATEST_EARLY }) });
        const r = await go([], fake);
        assert.equal(r.code, 0, r.err);
        assert.equal(isConfig(fake.order[0]), true);
        const w = r.json().window;
        assert.deepEqual([w.end, w.latestDate, w.endsYesterday], [LATEST_EARLY, LATEST_EARLY, false]);
        assert.match(w.from, /^(data_range_map \d+|max_date( − \d+ days)?)$/);
        assert.ok(fake.sent.length >= 1);
        for (const req of fake.sent) {
            const d = datesOf(req);
            assert.ok(d.end !== null || d.begin !== null, 'cfg.datesOf must say where this command\'s request carries its dates');
            assert.equal(d.end, w.end, 'the request carries the picker\'s last day, not yesterday');
            if (d.begin !== null) assert.equal(d.begin, w.begin);
        }
        const notes = r.err.split('\n').filter(Boolean);
        assert.equal(notes.length, 1, `one note, not one per request: ${r.err}`);
        assert.match(notes[0], new RegExp(`^\\[WINDOW_NOT_YESTERDAY\\] .+: the platform has data up to ${LATEST_EARLY}; the ${windowName} window is \\d{4}-\\d\\d-\\d\\d … ${LATEST_EARLY} — yesterday's data \\(${LATEST_YESTERDAY}\\) is not ready yet$`));
    });

    test(`${name}: the note is on stderr BEFORE the first data request is made - not after it, not when the transport closes - and it stays the only note when that request is refused`, async () => {
        const atRequest = [];
        const fake = fakeOf(() => { atRequest.push(fake.stderrNow()); return { st: 100704, msg: '测试：服务器错误' }; }, { config: pickerConfig({ latest: LATEST_EARLY }) });
        const r = await go([], fake);
        assert.equal(r.code, 1, r.err);
        assert.match(r.err, /PLATFORM_ERROR.*st 100704 — 测试：服务器错误/);
        const notes = (text) => text.split('\n').filter((line) => line.startsWith('[WINDOW_NOT_YESTERDAY]')).length;
        assert.ok(atRequest.length >= 1, 'a data request was made');
        // a command that sends several requests at once has several here: the note was there before every one of them
        for (const written of atRequest) assert.equal(notes(written), 1, `the note was already written when a data request was made: ${JSON.stringify(written)}`);
        assert.equal(notes(r.err), 1, 'and it is the only one');
        assert.ok(r.err.indexOf('[WINDOW_NOT_YESTERDAY]') < r.err.indexOf('PLATFORM_ERROR'), 'before the refusal');
        assert.equal(r.out, '', 'no result');
    });

    test(`${name}: once yesterday's data is there the window ends yesterday: endsYesterday true, nothing on stderr`, async () => {
        const fake = fakeOf(ok);
        const r = await go([], fake);
        assert.equal(r.code, 0, r.err);
        const w = r.json().window;
        assert.deepEqual([w.end, w.latestDate, w.endsYesterday], [LATEST_YESTERDAY, LATEST_YESTERDAY, true]);
        assert.equal(r.err, '', 'a window that ends yesterday says nothing on stderr');
        for (const req of fake.sent) assert.equal(datesOf(req).end, LATEST_YESTERDAY);
    });

    test(`${name}: a configuration that cannot be read ends the run with its own error before any data request — no yesterday as a fallback, nothing sent twice, nothing printed as a result`, async () => {
        for (const [what, c] of Object.entries(configFailures(cfg.pickerLabel ?? null, { windowName, endpoint: cfg.picker.endpoint }))) {
            const fake = fakeOf(() => { throw new Error('must not send'); }, { config: c.config, status: c.status ?? 200 });
            const r = await go([], fake);
            assert.equal(r.code, c.code, `${what}: ${r.err}`);
            assert.match(r.err, c.error, what);
            assert.equal(r.out, '', `${what}: no result`);
            assert.equal(fake.order.length, 1, `${what}: the configuration was asked once, nothing after it`);
            assert.equal(fake.sent.length, 0, what);
        }
    });
}

// ---- the matrix of a listing command -------------------------------------------------------------------------------------------

/**
 * The tests every numbered-listing command gets. `cfg`:
 *   command, mod, path, pageSize   the command name, its module, its endpoint, the page's own page size
 *   window                        'last7' | 'last30' | 'yesterday' | null — what the result's `window` must say
 *   picker, pickerLabel, datesOf  optional: the command reads its page's date picker first (see the header): { biz, path }, the label that leads its data request's errors, and where its request carries its dates
 *   expectedQuery(page, size)     the page's query fields for a request (an object of strings)
 *   row(i)                        the i-th made-up platform row (every field of it distinct from the others')
 *   answer(rows, total, page)     the platform's answer for those rows (the checked shape)
 *   expectRows(projected)         asserts the projection of rows row(0), row(1)
 *   breakers                      { name: (answer) => void } contract violations specific to this command (each must be SCHEMA_MISMATCH)
 *   listHolder(answer)            the object that holds the row list (for a table answer: its compass_general_table_value)
 *   listKey                       the key of the row list inside it ('data')
 *   totalHolder(answer, parent)   the object that holds `total` (page_result); with `parent` true, the object that holds page_result
 *   flat                          true when the rows sit at the top level of the answer (data: [...]): then `data` missing / a list is not a table violation
 *   plainRows                     true when the rows are plain objects, not { cell_info } rows: the two cell_info cases are skipped (the command's own breakers say what breaks a row)
 *   noPageResult                  true when the answer has no page_result object (its total is a plain top-level field): the "page_result missing" case is skipped
 *   rawRows(answer)               optional: the rows --raw must return (default: the answer's whole row list; differs when a pinned summary row is set aside)
 *   pageParam                     the page-number query field (default page_no)
 *   extraUsage                    optional: more argv lists that must be usage errors
 *   post, expectedBody(page, size), expectedHeaders, sizeParam   a POST read: the body the page sends (paging in the body: pageParam / sizeParam name its fields), exactly the headers the captures carry
 *   repeatMessage                 optional: the error a platform that ignores the page number must get, when the command's own page check catches it before the same-first-row check
 */
export function listMatrix(cfg) {
    const commands = { compass: { [cfg.command]: cfg.mod } };
    // a command with cfg.picker gets the configuration of its page's date picker answered (see the header); `picker` here is the answer to give instead of the usual one
    const fakeOf = (handler, picker = true) => fakeTransport(handler, { picker: cfg.picker ? picker : false });
    // the answer for `rows` on `page` when the request asked for `size` rows (a page reader that checks the platform's echo of the page size needs it)
    const answerOf = (rows, total, page, size = cfg.pageSize) => cfg.answer(rows, total, page, size);
    const name = cfg.label ? `${cfg.command} ${cfg.label}` : cfg.command;
    const base = cfg.argv ?? [];
    const go = (argv, fake) => run(['compass', cfg.command, ...base, ...argv], fake, commands);
    const rowsOf = (n) => Array.from({ length: n }, (_, i) => cfg.row(i));
    const pageParam = cfg.pageParam ?? 'page_no';
    const sizeParam = cfg.sizeParam ?? 'page_size';
    const pageOf = (req) => (cfg.post ? bodyOf(req)[pageParam] : query(req)[pageParam]);
    const sizeOf = (req) => (cfg.post ? bodyOf(req)[sizeParam] : query(req)[sizeParam]);
    const okFake = (n = 2) => fakeOf(() => answerOf(rowsOf(n), n, 1));

    test(`${name}: the page's request — one GET with exactly the fields the page sends`, async () => {
        const fake = okFake();
        const r = await go([], fake);
        assert.equal(r.code, 0, r.err);
        assert.equal(fake.sent.length, 1, 'a bare run is one request: the page\'s first view');
        const req = fake.sent[0];
        if (cfg.post) {
            assertPostRequest(req, { path: cfg.path, body: cfg.expectedBody(1, cfg.pageSize), headers: cfg.expectedHeaders });
            assert.deepEqual(query(req), cfg.expectedQuery ? cfg.expectedQuery(1, cfg.pageSize) : {});
        } else {
            assert.equal(req.method, 'GET');
            assert.equal(req.body, null);
            assert.equal(new URL(req.url).pathname, cfg.path);
            assert.deepEqual(query(req), cfg.expectedQuery(1, cfg.pageSize));
        }
        if (cfg.window) assert.match(r.json().window.begin, /^2026-09-\d\d$|^2026-08-\d\d$/);
        assert.equal(r.json().command, cfg.command);
        assert.equal(r.json().total, 2);
        assert.equal(r.json().complete, true);
    });

    test(`${name}: the projection — every field of a row is read as itself`, async () => {
        const r = await go([], okFake());
        assert.equal(r.code, 0, r.err);
        cfg.expectRows(r.json().rows);
    });

    test(`${name}: a legitimately empty listing is empty and complete, not an error`, async () => {
        const r = await go([], fakeOf(() => answerOf([], 0, 1)));
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(r.json().rows, []);
        assert.equal(r.json().complete, true);
        assert.equal(r.json().total, 0);
    });

    test(`${name}: a changed answer is SCHEMA_MISMATCH (exit 1, nothing printed), never "no data" — the list, the rows, the total`, async () => {
        const good = answerOf(rowsOf(2), 2, 1);
        const cases = {
            'the row list missing': (a) => { const holder = cfg.listHolder(a); delete holder[cfg.listKey]; },
            'the row list an object': (a) => { cfg.listHolder(a)[cfg.listKey] = {}; },
            'the row list null': (a) => { cfg.listHolder(a)[cfg.listKey] = null; },
            'a row that is null': (a) => { cfg.listHolder(a)[cfg.listKey][0] = null; },
            'a row that is a string': (a) => { cfg.listHolder(a)[cfg.listKey][0] = 'x'; },
            ...(cfg.plainRows ? {} : {
                'a row without cell_info': (a) => { delete cfg.listHolder(a)[cfg.listKey][0].cell_info; },
                'a row with an empty cell_info': (a) => { cfg.listHolder(a)[cfg.listKey][0].cell_info = {}; },
            }),
            'the total missing': (a) => { delete cfg.totalHolder(a).total; },
            'the total text': (a) => { cfg.totalHolder(a).total = 'many'; },
            'the total negative': (a) => { cfg.totalHolder(a).total = -1; },
            'the total fewer than the rows shown': (a) => { cfg.totalHolder(a).total = 1; },
            ...(cfg.noPageResult ? {} : { 'page_result missing': (a) => { delete cfg.totalHolder(a, true).page_result; } }),
            ...(cfg.flat ? { 'data missing': (a) => { delete a.data; } } : { 'data missing': (a) => { delete a.data; }, 'data a list': (a) => { a.data = []; } }),
            ...(cfg.breakers ?? {}),
        };
        for (const [what, fn] of Object.entries(cases)) {
            const r = await go([], fakeOf(() => damaged(good, fn)));
            assert.equal(r.code, 1, what);
            assert.match(r.err, /SCHEMA_MISMATCH/, what);
            assert.equal(r.out, '', `${what}: nothing is printed as a result`);
        }
        // a first page with no rows while the total counts some is a contradiction, not an empty list
        const none = await go([], fakeOf(() => damaged(answerOf(rowsOf(2), 2, 1), (a) => { cfg.listHolder(a)[cfg.listKey] = []; cfg.totalHolder(a).total = 7; })));
        assert.equal(none.code, 1);
        assert.match(none.err, /SCHEMA_MISMATCH.*carries no rows although "total" counts 7/);
    });

    test(`${name}: the platform's own refusal passes through with its code and words; a login answer is 77`, async () => {
        const refused = await go([], fakeOf(() => ({ st: 100704, msg: '测试：服务器错误' })));
        assert.equal(refused.code, 1);
        assert.match(refused.err, /PLATFORM_ERROR.*st 100704 — 测试：服务器错误/);
        const login = await go([], fakeOf(() => ({ st: 10008, msg: '账号未登录' })));
        assert.equal(login.code, 77);
        assert.match(login.err, /SESSION_EXPIRED/);
    });

    test(`${name}: paging — several pages, a short page ends the read, --limit, --max-pages, a page that repeats its first row is refused`, async () => {
        const size = 2;
        const pool = Array.from({ length: 5 }, (_, i) => cfg.row(i));
        const pager = () => fakeOf((req) => {
            const page = Number(pageOf(req));
            return answerOf(pool.slice((page - 1) * size, page * size), pool.length, page, size);
        });
        const all = pager();
        const r = await go(['--page-size', String(size), '--max-pages', '9'], all);
        assert.equal(r.code, 0, r.err);
        assert.equal(r.json().rows.length, 5);
        assert.equal(r.json().complete, true);
        assert.equal(all.sent.length, 3, 'pages of 2, 2 and 1 rows: the short page ends the read');
        assert.deepEqual(all.sent.map((q) => String(pageOf(q))), ['1', '2', '3']);
        assert.deepEqual(all.sent.map((q) => String(sizeOf(q))), ['2', '2', '2']);
        const limited = pager();
        const l = await go(['--page-size', String(size), '--limit', '3'], limited);
        assert.equal(l.json().rows.length, 3);
        assert.equal(l.json().complete, false, 'stopped by --limit: not the whole listing');
        assert.equal(limited.sent.length, 2, 'as many requests as the limit needs');
        const capped = pager();
        const c = await go(['--page-size', String(size), '--max-pages', '2'], capped);
        assert.equal(c.json().rows.length, 4);
        assert.equal(c.json().complete, false);
        assert.equal(capped.sent.length, 2);
        const repeat = await go(['--page-size', String(size), '--max-pages', '3'], fakeOf(() => answerOf(pool.slice(0, size), pool.length, 1, size)));
        assert.equal(repeat.code, 1);
        assert.match(repeat.err, cfg.repeatMessage ?? /opens with the same first row as page 1/);
        // a row that appears on two pages (the listing shifted while it was read): listed, and the read is not complete
        const shifted = await go(['--page-size', String(size), '--max-pages', '2'], fakeOf((req) => {
            const page = Number(pageOf(req));
            const rows = page === 1 ? [pool[0], pool[1]] : [pool[1], pool[2]];
            return answerOf(rows, 4, page, size);
        }));
        assert.equal(shifted.code, 0, shifted.err);
        assert.equal(shifted.json().complete, false);
        assert.equal(shifted.json().duplicateIds.length, 1);
    });

    test(`${name}: usage errors send nothing and open no transport`, async () => {
        const fake = fakeOf(() => { throw new Error('nothing may be sent'); });
        const argvs = [
            ['--page-size', '0'], ['--page-size', String(cfg.pageSize + 1)], ['--page-size', 'x'], ['--limit', '0'], ['--limit', 'x'], ['--max-pages', '0'], ['--max-pages', '-1'],
            ['--date', '2026-09-27'], ['--sort', 'pay_amt'], ['--transport', 'browser'], ['--transport', 'page', '--session-file', 'x'], ['extra'],
            ...(cfg.extraUsage ?? []),
        ];
        for (const argv of argvs) {
            const r = await go(argv, fake);
            assert.equal(r.code, 2, argv.join(' '));
        }
        assert.equal(fake.sent.length, 0);
        assert.equal(fake.box.made, 0);
    });

    test(`${name}: --raw returns the platform's rows untouched (and the answer is still checked)`, async () => {
        const answer = answerOf(rowsOf(2), 2, 1);
        const r = await go(['--raw'], fakeOf(() => answer));
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(r.json().rows, cfg.rawRows ? cfg.rawRows(answer) : cfg.listHolder(answer)[cfg.listKey]);
        const broken = await go(['--raw'], fakeOf(() => damaged(answer, (a) => { cfg.listHolder(a)[cfg.listKey][1] = 'x'; })));
        assert.equal(broken.code, 1);
        assert.match(broken.err, /SCHEMA_MISMATCH/);
    });

    test(`${name}: over HTTP the same request goes through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request`, async () => {
        const file = sessionAt(['compass']);
        const wrap = httpWrap(cfg);
        const ok = fakeFetch(wrap(() => answerOf(rowsOf(2), 2, 1)));
        const a = await runHttpMain(['compass', cfg.command, ...base, '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands, now: NOW } });
        assert.equal(a.code, 0, a.err);
        if (cfg.picker) assertConfigCall(ok, cfg.picker);
        const sentCalls = dataOnly(cfg, ok).filter((c) => c.method !== 'HEAD');
        assert.equal(sentCalls.length, 1);
        if (cfg.post) assert.deepEqual(dataOnly(cfg, ok).map((c) => c.method), ['HEAD', 'POST'], 'a POST read is preceded by the anti-forgery token step, once');
        const url = new URL(sentCalls[0].url);
        assert.equal(sentCalls[0].method, cfg.post ? 'POST' : 'GET');
        assert.equal(url.origin + url.pathname, `https://compass.jinritemai.com${cfg.path}`);
        if (cfg.post) assert.deepEqual(JSON.parse(sentCalls[0].body), cfg.expectedBody(1, cfg.pageSize));
        assert.deepEqual(Object.fromEntries(url.searchParams), cfg.post ? (cfg.expectedQuery ? cfg.expectedQuery(1, cfg.pageSize) : {}) : cfg.expectedQuery(1, cfg.pageSize));
        assert.equal(a.json().transport.kind, 'http');
        const empty = fakeFetch(wrap(() => new Response('', { status: 200 })));
        const b = await runHttpMain(['compass', cfg.command, ...base, '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands, now: NOW } });
        assert.equal(b.code, 1);
        assert.match(b.err, /SCHEMA_MISMATCH.*not JSON \(HTTP 200, 0 bytes\)/);
        assert.equal(dataOnly(cfg, empty).filter((c) => c.method !== 'HEAD').length, 1, 'no retry');
        assert.equal(b.out, '');
    });

    if (cfg.picker) {
        pickerTests(cfg, name, { go, fakeOf, ok: () => answerOf(rowsOf(2), 2, 1) });
        test(`${name}: paging with a picker — the configuration once, then page 1, then the rest, every page with the same window`, async () => {
            const pool = Array.from({ length: 5 }, (_, i) => cfg.row(i));
            const fake = fakeOf((req) => {
                const page = Number(pageOf(req));
                return answerOf(pool.slice((page - 1) * 2, page * 2), pool.length, page, 2);
            }, { config: pickerConfig({ latest: LATEST_EARLY }) });
            const r = await go(['--page-size', '2', '--max-pages', '9'], fake);
            assert.equal(r.code, 0, r.err);
            assert.equal(fake.configs.length, 1, 'one read of the configuration for the whole listing');
            assert.equal(isConfig(fake.order[0]), true);
            assert.equal(fake.order.length, 4, 'the configuration, then pages of 2, 2 and 1 rows');
            assert.equal(r.json().rows.length, 5);
            const datesOf = cfg.datesOf ?? datesOfQuery;
            assert.equal(new Set(fake.sent.map((req) => JSON.stringify(datesOf(req)))).size, 1, 'every page carries the same window');
            assert.equal(r.err.split('\n').filter(Boolean).length, 1, 'and the note is one, not one per page');
        });
    }

    test(`${name}: help is a read command's — first line, transport options, the window and what was not verified`, () => {
        const h = cfg.mod.help;
        assert.match(h.split('\n')[0], new RegExp(`^dy compass ${cfg.command} — .* \\(read only\\)$`));
        assert.match(h, /--transport <t>/);
        assert.match(h, /--page-size <n>/);
        assert.match(h, /--raw/);
        assert.match(h, /Not verified/);
        assert.equal(Object.hasOwn(cfg.mod.options, 'execute'), false, 'a read command has no --execute');
    });
}

// ---- the matrix of a single-answer command ---------------------------------------------------------------------------------------

/**
 * The tests every single-request command gets. `cfg`:
 *   command, mod, path
 *   window, picker, pickerLabel, datesOf   as in listMatrix (a command with a picker names its kind: 'last7' by default)
 *   expectedQuery()               the page's query fields (an object of strings), for the test clock
 *   answer()                      the platform's answer (the checked shape)
 *   expectResult(result)          asserts the projection of answer()
 *   breakers                      { name: (answer) => void } each must be SCHEMA_MISMATCH
 *   emptyAnswer                   optional: an answer that is legitimately empty, with expectEmpty(result)
 *   argv                          optional extra argv for every run (an option the command requires)
 *   label                         optional suffix for the test names (a scope, a part)
 *   rawOf(answer)                 optional: what --raw puts under `response` for that answer (default: the answer itself)
 *   answerFor(req)                optional, with picker: the answer to give a request when the answer carries the days of the window the request asked for (a trend chart whose points are checked against the
 *                                 window): the picker tests run the command with a last day with data other than yesterday, and a fixed answer() would carry the wrong days (default: answer())
 *   extraUsage                    optional argv lists that must be usage errors
 *   noData, rawBreak(answer)      an answer without a `data` object (its content sits beside st): the two generic `data` cases are skipped and rawBreak damages it for the --raw check
 *   post, expectedBody(), expectedHeaders   a POST read / the exact headers the captures carry
 */
export function readMatrix(cfg) {
    const commands = { compass: { [cfg.command]: cfg.mod } };
    const fakeOf = (handler, picker = true) => fakeTransport(handler, { picker: cfg.picker ? picker : false });
    const name = cfg.label ? `${cfg.command} ${cfg.label}` : cfg.command;
    const base = cfg.argv ?? [];
    const go = (argv, fake) => run(['compass', cfg.command, ...base, ...argv], fake, commands);

    test(`${name}: the page's request — one GET with exactly the fields the page sends`, async () => {
        const fake = fakeOf(() => cfg.answer());
        const r = await go([], fake);
        assert.equal(r.code, 0, r.err);
        assert.equal(fake.sent.length, 1);
        const req = fake.sent[0];
        if (cfg.post) {
            assertPostRequest(req, { path: cfg.path, body: cfg.expectedBody(), headers: cfg.expectedHeaders });
            assert.deepEqual(query(req), cfg.expectedQuery ? cfg.expectedQuery() : {});
        } else {
            assert.equal(req.method, 'GET');
            assert.equal(req.body, null);
            assert.equal(new URL(req.url).pathname, cfg.path);
            assert.deepEqual(query(req), cfg.expectedQuery());
            if (cfg.expectedHeaders) assert.deepEqual(Object.fromEntries(req.headers.map(([k, v]) => [k.toLowerCase(), v])), Object.fromEntries(Object.entries(cfg.expectedHeaders).map(([k, v]) => [k.toLowerCase(), v])));
        }
        assert.equal(r.json().command, cfg.command);
    });

    test(`${name}: the projection — every field is read as itself`, async () => {
        const r = await go([], fakeOf(() => cfg.answer()));
        assert.equal(r.code, 0, r.err);
        cfg.expectResult(r.json());
    });

    if (cfg.emptyAnswer) {
        test(`${name}: a legitimately empty answer is empty, not an error`, async () => {
            const r = await go([], fakeOf(() => cfg.emptyAnswer()));
            assert.equal(r.code, 0, r.err);
            cfg.expectEmpty(r.json());
        });
    }

    test(`${name}: a changed answer is SCHEMA_MISMATCH (exit 1, nothing printed), never "no data"`, async () => {
        const base0 = cfg.answer();
        const cases = {
            ...(cfg.noData ? {} : { 'data missing': (a) => { delete a.data; }, 'data null': (a) => { a.data = null; } }),
            ...(cfg.breakers ?? {}),
        };
        for (const [what, fn] of Object.entries(cases)) {
            const r = await go([], fakeOf(() => damaged(base0, fn)));
            assert.equal(r.code, 1, what);
            assert.match(r.err, /SCHEMA_MISMATCH/, what);
            assert.equal(r.out, '', `${what}: nothing is printed as a result`);
        }
    });

    test(`${name}: the platform's own refusal passes through with its code and words; a login answer is 77`, async () => {
        const refused = await go([], fakeOf(() => ({ st: 100704, msg: '测试：服务器错误' })));
        assert.equal(refused.code, 1);
        assert.match(refused.err, /PLATFORM_ERROR.*st 100704 — 测试：服务器错误/);
        const login = await go([], fakeOf(() => ({ st: 10008, msg: '账号未登录' })));
        assert.equal(login.code, 77);
        assert.match(login.err, /SESSION_EXPIRED/);
    });

    test(`${name}: usage errors send nothing and open no transport`, async () => {
        const fake = fakeOf(() => { throw new Error('nothing may be sent'); });
        const argvs = [['--date', '2026-09-27'], ['--days', '7'], ['--limit', '1'], ['--transport', 'browser'], ['--transport', 'page', '--session-file', 'x'], ['extra'], ...(cfg.extraUsage ?? [])];
        for (const argv of argvs) {
            const r = await go(argv, fake);
            assert.equal(r.code, 2, argv.join(' '));
        }
        assert.equal(fake.sent.length, 0);
        assert.equal(fake.box.made, 0);
    });

    test(`${name}: --raw keeps the platform's whole answer (and the answer is still checked)`, async () => {
        const answer = cfg.answer();
        const r = await go(['--raw'], fakeOf(() => answer));
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(r.json().response, cfg.rawOf ? cfg.rawOf(answer) : answer);
        const broken = await go(['--raw'], fakeOf(() => damaged(answer, cfg.rawBreak ?? ((a) => { delete a.data; }))));
        assert.equal(broken.code, 1);
        assert.match(broken.err, /SCHEMA_MISMATCH/);
    });

    test(`${name}: over HTTP the same request goes through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request`, async () => {
        const file = sessionAt(['compass']);
        const wrap = httpWrap(cfg);
        const ok = fakeFetch(wrap(() => cfg.answer()));
        const a = await runHttpMain(['compass', cfg.command, ...base, '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands, now: NOW } });
        assert.equal(a.code, 0, a.err);
        if (cfg.picker) assertConfigCall(ok, cfg.picker);
        const sentCalls = dataOnly(cfg, ok).filter((c) => c.method !== 'HEAD');
        assert.equal(sentCalls.length, 1);
        if (cfg.post) assert.deepEqual(dataOnly(cfg, ok).map((c) => c.method), ['HEAD', 'POST'], 'a POST read is preceded by the anti-forgery token step, once');
        const url = new URL(sentCalls[0].url);
        assert.equal(sentCalls[0].method, cfg.post ? 'POST' : 'GET');
        assert.equal(url.origin + url.pathname, `https://compass.jinritemai.com${cfg.path}`);
        if (cfg.post) assert.deepEqual(JSON.parse(sentCalls[0].body), cfg.expectedBody());
        assert.deepEqual(Object.fromEntries(url.searchParams), cfg.post ? (cfg.expectedQuery ? cfg.expectedQuery() : {}) : cfg.expectedQuery());
        const empty = fakeFetch(wrap(() => new Response('', { status: 200 })));
        const b = await runHttpMain(['compass', cfg.command, ...base, '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands, now: NOW } });
        assert.equal(b.code, 1);
        assert.match(b.err, /SCHEMA_MISMATCH.*not JSON \(HTTP 200, 0 bytes\)/);
        assert.equal(dataOnly(cfg, empty).filter((c) => c.method !== 'HEAD').length, 1, 'no retry');
        assert.equal(b.out, '');
    });

    if (cfg.picker) pickerTests(cfg, name, { go, fakeOf, ok: (req) => (cfg.answerFor ? cfg.answerFor(req) : cfg.answer()) });

    test(`${name}: help is a read command's — first line, transport options and what was not verified`, () => {
        const h = cfg.mod.help;
        assert.match(h.split('\n')[0], new RegExp(`^dy compass ${cfg.command} — .* \\(read only\\)$`));
        assert.match(h, /--transport <t>/);
        assert.match(h, /--raw/);
        assert.match(h, /Not verified/);
        assert.equal(Object.hasOwn(cfg.mod.options, 'execute'), false);
    });
}
