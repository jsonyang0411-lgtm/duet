import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    LATEST_EARLY, LATEST_YESTERDAY, addDays, assertConfigRequest, configFailures, datesOfQuery, expectedConfigRequest, isConfig, pathsOf, pickerConfig,
} from './compass-picker-fixtures.mjs';

// The tests the 罗盘 commands of the 交易 / 结算 / 退款 families get that read their page's date picker first (src/commands/compass/picker-window.mjs) and run on a fake transport of their own
// test file (the shared matrices of compass-analysis-harness.mjs give the same tests to the commands that run on a shared runner). Not a test file (no ".test." in the name). Every date here is
// made up: the fixtures' clock is 2026-09-29 10:00 Beijing (yesterday 2026-09-28), the early-hours case a last day with data of 2026-09-27.
//
// What a file passes (`cfg`):
//   name          the command, for the test names
//   label         the words that lead the command's data errors, the note and the configuration's errors ("罗盘交易趋势")
//   picker        { biz, path, headers? } as LITERALS (not the imported const): the configuration request the page's picker sent — path null = data_type alone;
//                 { endpoint: 'date_range_v3', sceneKey } for a page whose picker asks date_range_v3 with scene_key (the 结算分析 page) - the foundation's picker forms and fixtures
//                 (compass-picker-fixtures.mjs expectedConfigRequest) say what request each is
//   kind          'last7' (default) | 'last30' | 'yesterday': the window the command asks for
//   go(argv, fake)            runs the command through the dispatch: { code, out, err, json() } - and gives the fake `stderrNow()`, what the run has written to stderr so far (a handler asks it when a request is made)
//   fakeOf(handler, { config, status })   a fake transport that answers the date configuration itself (withPickerConfig): .order every request, .configs the configuration's, .sent the rest
//   ok            the handler that answers the command's own request(s) well
//   shape         an answer in the shape of the command's own data answer (a configuration that is that answer must be refused: another shape)
//   urlBefore     the exact URL of the command's FIRST data request as the command sent it before it read the configuration (captured from the unconverted command with the fixtures' clock);
//                 with a configuration whose last day with data is yesterday the converted command must still send exactly this, with the headers `headersBefore` (default none) and no body
//   windowOf(json)   the window object of the result (default json.window); datesOf(req)   where a request carries its dates (default the query's begin_date / end_date);
//                 dated(req)   false for a request of the command that carries no dates (the refund command's code_map_name): the date checks skip it (default: every request carries dates)
//   argv          arguments every run gets (an option the command requires)

const KINDS = {
    last7: { windowName: '近7天', days: 7, code: 21 },
    last30: { windowName: '近30天', days: 30, code: 23 },
    yesterday: { windowName: '近1天', days: 1, code: 20 },
};

/** The window the usual fixture configuration gives for `kind` when its last day with data is `latest`: the 7 / 30 days ending it (an entry of its own for 近7天 / 近30天), the one day for 近1天 (no entry: max_date). */
export function expectedWindow(kind, latest, yesterday = LATEST_YESTERDAY) {
    const k = KINDS[kind];
    return {
        dateType: String(k.code), dateTypeName: k.windowName, begin: addDays(latest, -(k.days - 1)), end: latest,
        latestDate: latest, endsYesterday: latest === yesterday, from: kind === 'yesterday' ? 'max_date' : `data_range_map ${k.code}`,
    };
}

/** The exact note a window that ends before yesterday gets (picker-window.mjs notePickerWindow), with the newline the stderr line ends in. */
export function expectedNote(label, kind) {
    const w = expectedWindow(kind, LATEST_EARLY);
    return `[WINDOW_NOT_YESTERDAY] ${label}: the platform has data up to ${w.latestDate}; the ${w.dateTypeName} window is ${w.begin} … ${w.end} — yesterday's data (${LATEST_YESTERDAY}) is not ready yet\n`;
}

export function windowSuite(cfg) {
    const { name, label, picker, go, fakeOf, ok, shape, urlBefore } = cfg;
    const configPath = expectedConfigRequest(picker).path;
    const kind = cfg.kind ?? 'last7';
    const windowOf = cfg.windowOf ?? ((json) => json.window);
    const datesOf = cfg.datesOf ?? datesOfQuery;
    const dated = cfg.dated ?? (() => true);
    const windowName = KINDS[kind].windowName;

    const pickerName = picker.endpoint === 'date_range_v3' ? `${picker.sceneKey}, scene_key via date_range_v3` : `${picker.biz}${picker.path === null ? ', data_type alone' : `, ${picker.path}`}`;
    test(`${name}: the first request is the page's date configuration (${pickerName}), read alone and once; the command's own request follows`, async () => {
        const fake = fakeOf(ok);
        const r = await go([], fake);
        assert.equal(r.code, 0, r.err);
        assert.equal(fake.configs.length, 1, 'one read of the configuration');
        assert.equal(isConfig(fake.order[0]), true, 'and it is the first request');
        assertConfigRequest(fake.order[0], picker);
        assert.ok(fake.order.length >= 2 && fake.order.slice(1).every((req) => !isConfig(req)), 'the configuration, then the command\'s own requests');
        assert.equal(fake.sent.length, fake.order.length - 1);
    });

    test(`${name}: a last day with data two days before today ends the ${windowName} window there — the request carries it (not yesterday), the result's window says where it came from, and ONE note on stderr says so`, async () => {
        const fake = fakeOf(ok, { config: pickerConfig({ latest: LATEST_EARLY }) });
        const r = await go([], fake);
        assert.equal(r.code, 0, r.err);
        assert.equal(isConfig(fake.order[0]), true);
        const want = expectedWindow(kind, LATEST_EARLY);
        assert.deepEqual(windowOf(r.json()), want);
        assert.ok(fake.sent.length >= 1);
        for (const req of fake.sent.filter(dated)) {
            const d = datesOf(req);
            assert.equal(d.end, want.end, 'the request carries the picker\'s last day, not yesterday');
            if (d.begin !== null) assert.equal(d.begin, want.begin);
            assert.doesNotMatch(req.url, /2026%2F09%2F28/, 'yesterday (2026-09-28) is not asked for');
        }
        assert.equal(r.err, expectedNote(label, kind), 'the note: once, in product-list\'s words, with the command\'s data label');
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

    test(`${name}: a refused data request is not repeated - the platform's refusal is the answer: no request is sent twice`, async () => {
        const urls = [];
        const fake = fakeOf((req) => { urls.push(req.url); return { st: 100704, msg: '测试：服务器错误' }; }, { config: pickerConfig({ latest: LATEST_EARLY }) });
        const r = await go([], fake);
        assert.equal(r.code, 1, r.err);
        assert.ok(urls.length >= 1, 'a data request was made');
        assert.equal(new Set(urls).size, urls.length, `a request was sent twice: ${urls.join(' | ')}`);
        assert.equal(fake.configs.length, 1, 'and the configuration was read once');
    });

    test(`${name}: with a last day with data of yesterday the command's request is byte-for-byte the one it sent before it read the configuration, the result's window says so, and stderr stays silent`, async () => {
        const fake = fakeOf(ok);
        const r = await go([], fake);
        assert.equal(r.code, 0, r.err);
        assert.equal(fake.sent[0].url, urlBefore);
        assert.equal(fake.sent[0].method, 'GET');
        assert.equal(fake.sent[0].body, null);
        assert.deepEqual(fake.sent[0].headers, cfg.headersBefore ?? []);
        assert.deepEqual(windowOf(r.json()), expectedWindow(kind, LATEST_YESTERDAY));
        assert.equal(r.err, '', 'a window that ends yesterday says nothing on stderr');
        // the picker's own rule when its configuration has no entry for the type: the days ending the last day with data - the same window
        if (kind !== 'yesterday') {
            const bare = fakeOf(ok, { config: pickerConfig({ without: [KINDS[kind].code] }) });
            const b = await go([], bare);
            assert.equal(b.code, 0, b.err);
            assert.equal(bare.sent[0].url, urlBefore);
            assert.equal(windowOf(b.json()).from, `max_date − ${KINDS[kind].days - 1} days`);
        }
    });

    test(`${name}: a configuration that cannot be read ends the run with its own error before any data request - no yesterday as a fallback, nothing sent twice, nothing printed as a result`, async () => {
        for (const [what, c] of Object.entries(configFailures(label, { windowName, otherShape: shape, endpoint: picker.endpoint }))) {
            const fake = fakeOf(() => { throw new Error('must not send'); }, { config: c.config, status: c.status ?? 200 });
            const r = await go([], fake);
            assert.equal(r.code, c.code, `${what}: ${r.err}`);
            assert.match(r.err, c.error, what);
            assert.equal(r.out, '', `${what}: no result`);
            assert.deepEqual(pathsOf(fake.order), [configPath], `${what}: the configuration was asked once, nothing after it`);
            assert.equal(fake.sent.length, 0, what);
            assert.doesNotMatch(r.err, /WINDOW_NOT_YESTERDAY/, what);
        }
    });
}
