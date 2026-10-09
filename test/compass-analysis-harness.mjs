import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import { fakeFetch, run as runHttpMain, sessionAt } from './http-helpers.mjs';

// The stand-in platform and the shared test matrix of the 罗盘 analysis read commands (compass-video, compass-marketing, compass-service-detail,
// compass-crowd, compass-talent …). Not a test file (no ".test." in the name), so node --test test/*.test.mjs does not run it. Every number and
// text used with it is made up; the answer shapes are the ones the 2026-09-28 page captures showed.
//
// A command's test file builds its fixtures (an answer for a list of rows, a row) and calls listMatrix() / readMatrix(), which define the
// tests every command gets: the request the page sends, the projection, the legitimately empty answer, every contract violation being
// SCHEMA_MISMATCH (never "no data"), the platform's own error and a login answer, paging, usage errors that send nothing, --raw, and one run
// over HTTP (the same request through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request). Every run also checks the
// lifecycle: what a run opens it closes, and a usage error opens nothing.

/** 2026-09-29 10:00 Beijing time: the 近7天 window is 2026-09-22 … 2026-09-28, the 近30天 window 2026-08-30 … 2026-09-28. */
export const NOW = () => Date.parse('2026-09-29T10:00:00+08:00');

export function fakeTransport(handler) {
    const sent = [];
    const box = { made: 0, closed: 0 };
    return {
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
}

/** Runs one command through the real dispatch (the `commands` test hook), checking the lifecycle every time. */
export async function run(argv, fake, commands) {
    const out = [];
    const err = [];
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

// ---- the matrix of a listing command -------------------------------------------------------------------------------------------

/**
 * The tests every numbered-listing command gets. `cfg`:
 *   command, mod, path, pageSize   the command name, its module, its endpoint, the page's own page size
 *   window                        'last7' | 'last30' | null — what the result's `window` must say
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
    const okFake = (n = 2) => fakeTransport(() => answerOf(rowsOf(n), n, 1));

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
        const r = await go([], fakeTransport(() => answerOf([], 0, 1)));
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
            const r = await go([], fakeTransport(() => damaged(good, fn)));
            assert.equal(r.code, 1, what);
            assert.match(r.err, /SCHEMA_MISMATCH/, what);
            assert.equal(r.out, '', `${what}: nothing is printed as a result`);
        }
        // a first page with no rows while the total counts some is a contradiction, not an empty list
        const none = await go([], fakeTransport(() => damaged(answerOf(rowsOf(2), 2, 1), (a) => { cfg.listHolder(a)[cfg.listKey] = []; cfg.totalHolder(a).total = 7; })));
        assert.equal(none.code, 1);
        assert.match(none.err, /SCHEMA_MISMATCH.*carries no rows although "total" counts 7/);
    });

    test(`${name}: the platform's own refusal passes through with its code and words; a login answer is 77`, async () => {
        const refused = await go([], fakeTransport(() => ({ st: 100704, msg: '测试：服务器错误' })));
        assert.equal(refused.code, 1);
        assert.match(refused.err, /PLATFORM_ERROR.*st 100704 — 测试：服务器错误/);
        const login = await go([], fakeTransport(() => ({ st: 10008, msg: '账号未登录' })));
        assert.equal(login.code, 77);
        assert.match(login.err, /SESSION_EXPIRED/);
    });

    test(`${name}: paging — several pages, a short page ends the read, --limit, --max-pages, a page that repeats its first row is refused`, async () => {
        const size = 2;
        const pool = Array.from({ length: 5 }, (_, i) => cfg.row(i));
        const pager = () => fakeTransport((req) => {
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
        const repeat = await go(['--page-size', String(size), '--max-pages', '3'], fakeTransport(() => answerOf(pool.slice(0, size), pool.length, 1, size)));
        assert.equal(repeat.code, 1);
        assert.match(repeat.err, cfg.repeatMessage ?? /opens with the same first row as page 1/);
        // a row that appears on two pages (the listing shifted while it was read): listed, and the read is not complete
        const shifted = await go(['--page-size', String(size), '--max-pages', '2'], fakeTransport((req) => {
            const page = Number(pageOf(req));
            const rows = page === 1 ? [pool[0], pool[1]] : [pool[1], pool[2]];
            return answerOf(rows, 4, page, size);
        }));
        assert.equal(shifted.code, 0, shifted.err);
        assert.equal(shifted.json().complete, false);
        assert.equal(shifted.json().duplicateIds.length, 1);
    });

    test(`${name}: usage errors send nothing and open no transport`, async () => {
        const fake = fakeTransport(() => { throw new Error('nothing may be sent'); });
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
        const r = await go(['--raw'], fakeTransport(() => answer));
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(r.json().rows, cfg.rawRows ? cfg.rawRows(answer) : cfg.listHolder(answer)[cfg.listKey]);
        const broken = await go(['--raw'], fakeTransport(() => damaged(answer, (a) => { cfg.listHolder(a)[cfg.listKey][1] = 'x'; })));
        assert.equal(broken.code, 1);
        assert.match(broken.err, /SCHEMA_MISMATCH/);
    });

    test(`${name}: over HTTP the same request goes through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request`, async () => {
        const file = sessionAt(['compass']);
        const wrap = cfg.post ? withToken : (h) => h;
        const ok = fakeFetch(wrap(() => answerOf(rowsOf(2), 2, 1)));
        const a = await runHttpMain(['compass', cfg.command, ...base, '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands, now: NOW } });
        assert.equal(a.code, 0, a.err);
        const sentCalls = ok.calls.filter((c) => c.method !== 'HEAD');
        assert.equal(sentCalls.length, 1);
        if (cfg.post) assert.deepEqual(ok.calls.map((c) => c.method), ['HEAD', 'POST'], 'a POST read is preceded by the anti-forgery token step, once');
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
        assert.equal(empty.calls.filter((c) => c.method !== 'HEAD').length, 1, 'no retry');
        assert.equal(b.out, '');
    });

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
 *   expectedQuery()               the page's query fields (an object of strings), for the test clock
 *   answer()                      the platform's answer (the checked shape)
 *   expectResult(result)          asserts the projection of answer()
 *   breakers                      { name: (answer) => void } each must be SCHEMA_MISMATCH
 *   emptyAnswer                   optional: an answer that is legitimately empty, with expectEmpty(result)
 *   argv                          optional extra argv for every run (an option the command requires)
 *   label                         optional suffix for the test names (a scope, a part)
 *   rawOf(answer)                 optional: what --raw puts under `response` for that answer (default: the answer itself)
 *   extraUsage                    optional argv lists that must be usage errors
 *   noData, rawBreak(answer)      an answer without a `data` object (its content sits beside st): the two generic `data` cases are skipped and rawBreak damages it for the --raw check
 *   post, expectedBody(), expectedHeaders   a POST read / the exact headers the captures carry
 */
export function readMatrix(cfg) {
    const commands = { compass: { [cfg.command]: cfg.mod } };
    const name = cfg.label ? `${cfg.command} ${cfg.label}` : cfg.command;
    const base = cfg.argv ?? [];
    const go = (argv, fake) => run(['compass', cfg.command, ...base, ...argv], fake, commands);

    test(`${name}: the page's request — one GET with exactly the fields the page sends`, async () => {
        const fake = fakeTransport(() => cfg.answer());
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
        const r = await go([], fakeTransport(() => cfg.answer()));
        assert.equal(r.code, 0, r.err);
        cfg.expectResult(r.json());
    });

    if (cfg.emptyAnswer) {
        test(`${name}: a legitimately empty answer is empty, not an error`, async () => {
            const r = await go([], fakeTransport(() => cfg.emptyAnswer()));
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
            const r = await go([], fakeTransport(() => damaged(base0, fn)));
            assert.equal(r.code, 1, what);
            assert.match(r.err, /SCHEMA_MISMATCH/, what);
            assert.equal(r.out, '', `${what}: nothing is printed as a result`);
        }
    });

    test(`${name}: the platform's own refusal passes through with its code and words; a login answer is 77`, async () => {
        const refused = await go([], fakeTransport(() => ({ st: 100704, msg: '测试：服务器错误' })));
        assert.equal(refused.code, 1);
        assert.match(refused.err, /PLATFORM_ERROR.*st 100704 — 测试：服务器错误/);
        const login = await go([], fakeTransport(() => ({ st: 10008, msg: '账号未登录' })));
        assert.equal(login.code, 77);
        assert.match(login.err, /SESSION_EXPIRED/);
    });

    test(`${name}: usage errors send nothing and open no transport`, async () => {
        const fake = fakeTransport(() => { throw new Error('nothing may be sent'); });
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
        const r = await go(['--raw'], fakeTransport(() => answer));
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(r.json().response, cfg.rawOf ? cfg.rawOf(answer) : answer);
        const broken = await go(['--raw'], fakeTransport(() => damaged(answer, cfg.rawBreak ?? ((a) => { delete a.data; }))));
        assert.equal(broken.code, 1);
        assert.match(broken.err, /SCHEMA_MISMATCH/);
    });

    test(`${name}: over HTTP the same request goes through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request`, async () => {
        const file = sessionAt(['compass']);
        const wrap = cfg.post ? withToken : (h) => h;
        const ok = fakeFetch(wrap(() => cfg.answer()));
        const a = await runHttpMain(['compass', cfg.command, ...base, '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands, now: NOW } });
        assert.equal(a.code, 0, a.err);
        const sentCalls = ok.calls.filter((c) => c.method !== 'HEAD');
        assert.equal(sentCalls.length, 1);
        if (cfg.post) assert.deepEqual(ok.calls.map((c) => c.method), ['HEAD', 'POST'], 'a POST read is preceded by the anti-forgery token step, once');
        const url = new URL(sentCalls[0].url);
        assert.equal(sentCalls[0].method, cfg.post ? 'POST' : 'GET');
        assert.equal(url.origin + url.pathname, `https://compass.jinritemai.com${cfg.path}`);
        if (cfg.post) assert.deepEqual(JSON.parse(sentCalls[0].body), cfg.expectedBody());
        assert.deepEqual(Object.fromEntries(url.searchParams), cfg.post ? (cfg.expectedQuery ? cfg.expectedQuery() : {}) : cfg.expectedQuery());
        const empty = fakeFetch(wrap(() => new Response('', { status: 200 })));
        const b = await runHttpMain(['compass', cfg.command, ...base, '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands, now: NOW } });
        assert.equal(b.code, 1);
        assert.match(b.err, /SCHEMA_MISMATCH.*not JSON \(HTTP 200, 0 bytes\)/);
        assert.equal(empty.calls.filter((c) => c.method !== 'HEAD').length, 1, 'no retry');
        assert.equal(b.out, '');
    });

    test(`${name}: help is a read command's — first line, transport options and what was not verified`, () => {
        const h = cfg.mod.help;
        assert.match(h.split('\n')[0], new RegExp(`^dy compass ${cfg.command} — .* \\(read only\\)$`));
        assert.match(h, /--transport <t>/);
        assert.match(h, /--raw/);
        assert.match(h, /Not verified/);
        assert.equal(Object.hasOwn(cfg.mod.options, 'execute'), false);
    });
}
