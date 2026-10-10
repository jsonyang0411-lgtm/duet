import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    LATEST_EARLY, LATEST_YESTERDAY, assertConfigRequest, configFailures, datesOfQuery, expectedConfigRequest, pathOf, pathsOf, pickerConfig,
} from './compass-picker-fixtures.mjs';

/**
 * A command module whose configuration read is answered by the test, whatever the fake behind it is: for a page whose date control is NOT one of the foundation's three picker endpoints (date-windows.mjs PICKER_ENDPOINTS:
 * the 核心人群 page's 「数据时间」 control asks GET /business_api/common/data_range?data_type=106, an answer of its own shape, { min_date, max_date }, which the command reads itself: core-crowd.mjs crowdRange) and a test
 * file whose generic matrices (compass-analysis-harness.mjs readMatrix) only know those three endpoints. The module it
 * returns has the same help and options; its run hands the command a ctx whose transport (page: ctx.makeTransport) and fetch (http: ctx.fetch) answer `path` themselves - `answer` is an answer object,
 * a text or a function returning either, `status` the HTTP status - and pass everything else on. The request to `path` never reaches the fake behind (it keeps the command's own requests in `sent` /
 * `calls`). `seen`, if given, collects every request of the run in order, the configuration's included, as { url, method, headers, body }.
 */
export function withExtraConfig(mod, { path, answer, status = 200, seen = null }) {
    const reply = () => {
        const out = typeof answer === 'function' ? answer() : answer;
        return typeof out === 'string' ? out : JSON.stringify(out);
    };
    return {
        ...mod,
        run: (opts, ctx) => {
            const patched = { ...ctx };
            if (typeof ctx.makeTransport === 'function') {
                patched.makeTransport = (site, o) => {
                    const t = ctx.makeTransport(site, o);
                    const request = t.request.bind(t);
                    t.request = async (req, ...rest) => {
                        seen?.push({ url: req.url, method: req.method, headers: req.headers, body: req.body });
                        if (pathOf(req) !== path) return request(req, ...rest);
                        return { sent: true, status, text: reply(), responseURL: req.url, signing: {}, headerNames: [] };
                    };
                    return t;
                };
            }
            if (typeof ctx.fetch === 'function') {
                patched.fetch = async (url, init) => {
                    seen?.push({ url: String(url), method: init?.method, headers: init?.headers, body: init?.body });
                    if (new URL(url).pathname !== path) return ctx.fetch(url, init);
                    return new Response(reply(), { status, headers: { 'content-type': 'application/json' } });
                };
            }
            return mod.run(opts, patched);
        },
    };
}

// The tests every command of the search / market-rank / crowd / marketing family gets when it reads its page's date picker first (src/commands/compass/picker-window.mjs). Not a test file (no
// ".test." in the name), so node --test does not run it. It is the checklist (a)-(f) of the picker work (the foundation's handoff, section 4) for a test file with a fake transport of its own
// (the matrices of compass-analysis-harness.mjs give the same to the commands that use them): a test file calls pickerCommandTests({...}) once per converted command.
//
//   name         'compass search-overview'
//   run          (argv, fake) → { code, out, err, json() }: the test file's own run; it must give the fake `fake.stderrNow()` (what the run has written to stderr so far) like the harness run() does - the
//                note-before-the-request test asks the fake that question from inside the stand-in platform's handler
//   fakeOf       (handler, config) → a fake made by the file's fakeTransport(handler, config): it answers the date configuration itself (withPickerConfig) and has fake.order (every request, configuration
//                first), fake.configs and fake.sent (the command's own requests); config is what withPickerConfig takes ({ config, status })
//   argv         the command's argv, without options that change the request ('compass', 'search-terms', '--industry-id', …)
//   ok           (req, n) → the answer of the command's own request(s), well formed
//   picker       { biz, path } AS LITERALS (the module's PICKER must say the same, field by field); { endpoint: 'date_range_v3', sceneKey } or { endpoint: 'live_rank/data_range', biz, path } for a page whose
//                picker asks a sibling of data_range_v2 (the foundation's PICKER_ENDPOINTS; withPickerConfig answers all three and the request is checked by assertConfigRequest)
//   configBefore { url, headers } of the configuration request as this family's own code sent it before the foundation's mechanism was used (the bytes of the capture): REQUIRED for a picker with an `endpoint`,
//                so a mechanism that sends another URL, another key or other headers for the same picker is caught by a literal and not only by the table it was built from
//   mod          the command's module: mod.PICKER is compared with `picker`
//   label        the words that lead the data request's errors and the note ('罗盘搜索概况')
//   windowName   '近7天' | '近30天' | '近1天'
//   dataPaths    the paths of the command's own requests, in order, for a run with `argv` (e.g. [CATE_PATH, TERMS_PATH])
//   datedIndex   the index in dataPaths of the request whose bytes (url, headers, body) are pinned against `before`
//   before       { url, headers, body } of that request as the UNCONVERTED command sent it (cpw-old-request.mjs, with the tests' clock 2026-09-29 10:00 Beijing)
//   datesOf      (req) → { begin, end } as Beijing days (default: the query's begin_date / end_date)
//   result       'market' (top-level dateType / dateTypeName and window { begin, end, latestDate, endsYesterday, from }) | 'analysis' (window { dateType, dateTypeName, begin, end, latestDate, endsYesterday, from })
//   dateTypeOf   for 'analysis': { dateType, dateTypeName } the result's window carries (default 21 / 近7天 — a marketing endpoint says its own)
//   rawKey       where --raw puts the platform's answer in the result ('response' by default; 'rows' for a listing)
//   otherShape   an answer in the data request's shape, for the configuration-failure table
//   httpUnsupported  true: the command is refused with --transport http (src/transports.mjs HTTP_UNSUPPORTED)
export function pickerCommandTests(cfg) {
    const datesOf = cfg.datesOf ?? datesOfQuery;
    const configPath = expectedConfigRequest(cfg.picker).path;
    const isConfig = (req) => pathOf(req) === configPath;
    if (cfg.picker.endpoint !== undefined && !cfg.configBefore) throw new Error(`${cfg.name}: a picker with an endpoint needs configBefore - the literal request its configuration read has always sent`);
    const go = (fake, extra = []) => cfg.run([...cfg.argv, ...extra], fake);
    const windowKeys = cfg.result === 'analysis' ? ['dateType', 'dateTypeName', 'begin', 'end', 'latestDate', 'endsYesterday', 'from'] : ['begin', 'end', 'latestDate', 'endsYesterday', 'from'];
    const dateType = cfg.dateTypeOf ?? { dateType: '21', dateTypeName: '近7天' };
    const days = { 近1天: 1, 近7天: 7, 近30天: 30 }[cfg.windowName];
    const beginOf = (end) => new Date(Date.parse(`${end}T00:00:00Z`) - (days - 1) * 86400e3).toISOString().slice(0, 10);
    const expectWindow = (w, end, latest, endsYesterday) => {
        assert.deepEqual(Object.keys(w), windowKeys, 'the window carries the fields a picker window carries, in this order');
        assert.deepEqual([w.end, w.latestDate, w.endsYesterday], [end, latest, endsYesterday]);
        assert.equal(w.begin, beginOf(end));
        if (cfg.result === 'analysis') assert.deepEqual([w.dateType, w.dateTypeName], [dateType.dateType, dateType.dateTypeName]);
    };
    const note = (latest) => `[WINDOW_NOT_YESTERDAY] ${cfg.label}: the platform has data up to ${latest}; the ${cfg.windowName} window is ${beginOf(latest)} … ${latest} — yesterday's data (${LATEST_YESTERDAY}) is not ready yet\n`;

    test(`${cfg.name}: it names its page's date picker ${cfg.picker.endpoint ?? 'data_range_v2'} ${cfg.picker.sceneKey ?? `${cfg.picker.biz} / ${cfg.picker.path}`} (the module says so, literally)`, () => {
        assert.deepEqual({ ...cfg.mod.PICKER }, cfg.picker, 'the picker, field by field, as literals');
        assert.equal(Object.isFrozen(cfg.mod.PICKER), true);
    });

    test(`${cfg.name}: the date configuration is the first request of a run, asked once and alone, in the picker's form; the command's own requests follow`, async () => {
        const fake = cfg.fakeOf(cfg.ok, {});
        const r = await go(fake);
        assert.equal(r.code, 0, r.err);
        assert.equal(fake.configs.length, 1, 'one read of the configuration');
        assert.equal(isConfig(fake.order[0]), true, 'and it is the first request');
        assertConfigRequest(fake.order[0], cfg.picker);
        assert.equal(fake.order.slice(1).some(isConfig), false, 'and the only one');
        assert.deepEqual(pathsOf(fake.order).slice(1), cfg.dataPaths, 'then the command\'s own requests, in their old order');
        assert.equal(fake.sent.length, cfg.dataPaths.length);
    });

    if (cfg.configBefore) {
        test(`${cfg.name}: the configuration request is byte-for-byte the one this command has always sent (URL, headers, no body) - the foundation's ${cfg.picker.endpoint ?? 'data_range_v2'} request, not a near copy`, async () => {
            const fake = cfg.fakeOf(cfg.ok, {});
            const r = await go(fake);
            assert.equal(r.code, 0, r.err);
            const req = fake.order[0];
            assert.equal(req.method, 'GET');
            assert.equal(req.url, cfg.configBefore.url);
            assert.deepEqual(req.headers, cfg.configBefore.headers);
            assert.equal(req.body, null);
        });
    }

    test(`${cfg.name}: a last day with data two days before today ends the window there - every dated request carries it (not yesterday), the result says so and ONE note appears on stderr, before the data is asked`, async () => {
        const fake = cfg.fakeOf(cfg.ok, { config: pickerConfig({ latest: LATEST_EARLY }) });
        const r = await go(fake);
        assert.equal(r.code, 0, r.err);
        expectWindow(r.json().window, LATEST_EARLY, LATEST_EARLY, false);
        assert.match(r.json().window.from, /^(data_range_map \d+|max_date( − \d+ days)?)$/);
        const dated = fake.sent.filter((req) => datesOf(req).end !== null);
        assert.ok(dated.length >= 1, 'cfg.datesOf must find the dates in the command\'s own request');
        for (const req of dated) {
            const d = datesOf(req);
            assert.equal(d.end, LATEST_EARLY, 'the request carries the picker\'s last day, not yesterday');
            if (d.begin !== null) assert.equal(d.begin, beginOf(LATEST_EARLY));
        }
        assert.equal(r.err, note(LATEST_EARLY), 'exactly one note, in product-list\'s words');
        if (cfg.result !== 'analysis') {
            const res = r.json();
            assert.deepEqual([res.dateType, res.dateTypeName], ['21', '近7天']);
        }
    });

    test(`${cfg.name}: the note is on stderr BEFORE every data request is made - not after it, not only when it was answered well - and it is the only note when the platform refuses that request`, async () => {
        const atRequest = [];
        const fake = cfg.fakeOf(() => { atRequest.push(fake.stderrNow()); return { st: 100704, msg: '测试：服务器错误' }; }, { config: pickerConfig({ latest: LATEST_EARLY }) });
        const r = await go(fake);
        assert.equal(r.code, 1, r.err);
        assert.match(r.err, /\[PLATFORM_ERROR\] .*st 100704 — 测试：服务器错误/);
        assert.ok(atRequest.length >= 1, 'a data request was made');
        // a command that sends several requests at once has several here: the note was there, once, before every one of them
        for (const written of atRequest) assert.equal(written, note(LATEST_EARLY), 'the note was already on stderr, alone, when a data request was made');
        assert.equal(r.err.split('\n').filter((line) => line.startsWith('[WINDOW_NOT_YESTERDAY]')).length, 1, 'and it is the only one');
        assert.ok(r.err.indexOf('[WINDOW_NOT_YESTERDAY]') < r.err.indexOf('[PLATFORM_ERROR]'), 'before the refusal');
        assert.equal(r.out, '', 'no result');
    });

    test(`${cfg.name}: once yesterday's data is there the window ends yesterday (endsYesterday true) and the run is silent on stderr`, async () => {
        const fake = cfg.fakeOf(cfg.ok, {});
        const r = await go(fake);
        assert.equal(r.code, 0, r.err);
        expectWindow(r.json().window, LATEST_YESTERDAY, LATEST_YESTERDAY, true);
        assert.equal(r.json().window.from, cfg.windowName === '近1天' ? 'max_date' : cfg.windowName === '近30天' ? 'data_range_map 23' : 'data_range_map 21');
        assert.equal(r.err, '', 'a window that ends yesterday says nothing on stderr');
        // the picker's fallback rule when the configuration has no range of its own for the window: the days ending the last day with data - the same window
        const bare = cfg.fakeOf(cfg.ok, { config: pickerConfig({ without: [20, 21, 23] }) });
        const b = await go(bare);
        assert.equal(b.code, 0, b.err);
        assert.match(b.json().window.from, /^max_date/);
        assert.deepEqual(bare.sent.map((req) => req.url), fake.sent.map((req) => req.url), 'the same requests either way');
    });

    test(`${cfg.name}: with a last day with data of yesterday the command's request is byte-for-byte what it was before the configuration was read (URL, headers, body)`, async () => {
        const fake = cfg.fakeOf(cfg.ok, {});
        const r = await go(fake);
        assert.equal(r.code, 0, r.err);
        const req = fake.sent[cfg.datedIndex ?? 0];
        assert.equal(req.method, 'GET');
        assert.equal(req.url, cfg.before.url);
        assert.deepEqual(req.headers, cfg.before.headers);
        assert.equal(req.body, cfg.before.body ?? null);
    });

    test(`${cfg.name}: a configuration that cannot be read ends the run with its own error before any data request - no yesterday as a fallback, nothing sent twice, nothing printed as a result`, async () => {
        for (const [what, c] of Object.entries(configFailures(cfg.label, { windowName: cfg.windowName, otherShape: cfg.otherShape ?? null, endpoint: cfg.picker.endpoint }))) {
            const fake = cfg.fakeOf(() => { throw new Error('must not send'); }, { config: c.config, status: c.status ?? 200 });
            const r = await go(fake);
            assert.equal(r.code, c.code, `${what}: ${r.err}`);
            assert.match(r.err, c.error, what);
            assert.equal(r.out, '', `${what}: no result`);
            assert.deepEqual(pathsOf(fake.order), [configPath], `${what}: the configuration was asked once and nothing after it`);
            assert.equal(fake.sent.length, 0, what);
            assert.doesNotMatch(r.err, /WINDOW_NOT_YESTERDAY/, what);
        }
    });

    test(`${cfg.name}: --raw keeps the platform's answer and the window the picker gave; the configuration is read once either way`, async () => {
        const fake = cfg.fakeOf(cfg.ok, { config: pickerConfig({ latest: LATEST_EARLY }) });
        const r = await go(fake, ['--raw']);
        assert.equal(r.code, 0, r.err);
        assert.notEqual(r.json()[cfg.rawKey ?? 'response'], undefined, 'the platform\'s answer is there');
        expectWindow(r.json().window, LATEST_EARLY, LATEST_EARLY, false);
        assert.equal(fake.configs.length, 1);
        assert.equal(r.err, note(LATEST_EARLY));
    });

    test(`${cfg.name}: a usage error is raised before the transport exists - not even the configuration is read`, async () => {
        const fake = cfg.fakeOf(() => { throw new Error('must not send'); }, {});
        const r = await go(fake, ['--no-such-option']);
        assert.equal(r.code, 2);
        assert.equal(fake.order.length, 0);
        assert.equal(fake.box.made, 0);
    });
}
