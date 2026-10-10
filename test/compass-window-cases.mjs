import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NOW, fakeTransport, query, run } from './compass-analysis-harness.mjs';
import { LATEST_EARLY, LATEST_YESTERDAY, RANGE, assertConfigRequest, dataCalls, pathsOf, pickerConfig, withPickerFetch } from './compass-picker-fixtures.mjs';
import { fakeFetch, run as runHttpMain, sessionAt } from './http-helpers.mjs';

// The tests the 罗盘 体验 commands (售后分析 / 客服分析 pages: aftersales-operators, aftersales-products, aftersales-tips, customer-intent, customer-intent-detail, customer-staff, customer-tips) get
// beyond the generic matrix of compass-analysis-harness.mjs, written once and called by the test files that hold those commands' fixtures. Not a test file (no ".test." in the name).
//
// Each case says what only a hand-written test can: the picker's literal names (not the imported constant), the request exactly as the UNCONVERTED command sent it with the test clock
// (`before`, printed by that command, nothing sent: the usual case must still send exactly that), its headers, the label that leads its messages, and a good answer. The cases cover
// 近30天 on a page whose picker is read first (src/commands/compass/picker-window.mjs); the window with the test clock is 2026-08-30 … 2026-09-28 when the last day with data is yesterday and
// 2026-08-29 … 2026-09-27 when it is the day before.

export const WINDOW_EARLY = Object.freeze({ dateType: '23', dateTypeName: '近30天', begin: '2026-08-29', end: '2026-09-27', latestDate: '2026-09-27', endsYesterday: false, from: 'data_range_map 23' });
export const WINDOW_USUAL = Object.freeze({ dateType: '23', dateTypeName: '近30天', begin: '2026-08-30', end: '2026-09-28', latestDate: LATEST_YESTERDAY, endsYesterday: true, from: 'data_range_map 23' });

/**
 * `cases`: [{ command, mod, argv, picker: { biz, path }, label, headers, path, before, answer() }] - `argv` selects the variant of a command that has two requests, `before` is the whole
 * URL of its first request as the unconverted command sent it, `headers` the headers of that request, `label` the words that lead its messages and the note, `answer()` a good answer
 * to it. Every request of these commands carries its window in the query (begin_date / end_date / date_type).
 */
export function windowCaseTests(cases) {
    for (const c of cases) {
        const name = `${c.command}${c.argv.length ? ` ${c.argv.join(' ')}` : ''}`;
        const go = (argv, fake) => run(['compass', c.command, ...c.argv, ...argv], fake, { compass: { [c.command]: c.mod } });

        test(`${name}: the first request is the page's date configuration (${c.picker.biz}, ${c.picker.path}); the page's own request is asked second with the 30 days the configuration gives - a last day with data two days before today, and the request does not carry yesterday`, async () => {
            const fake = fakeTransport(c.answer, { picker: { config: pickerConfig({ latest: LATEST_EARLY }) } });
            const r = await go([], fake);
            assert.equal(r.code, 0, r.err);
            assert.deepEqual(pathsOf(fake.order), [RANGE, c.path], 'the configuration alone first, then the page\'s request');
            assertConfigRequest(fake.order[0], c.picker);
            assert.deepEqual(c.mod.PICKER, c.picker);
            assert.ok(Object.isFrozen(c.mod.PICKER));
            assert.deepEqual([query(fake.sent[0]).begin_date, query(fake.sent[0]).end_date, query(fake.sent[0]).date_type], ['2026/08/29 00:00:00', '2026/09/27 00:00:00', '23']);
            assert.doesNotMatch(fake.sent[0].url, /2026%2F09%2F28/, 'yesterday (2026-09-28) is not asked for');
            assert.deepEqual(r.json().window, WINDOW_EARLY);
            assert.equal(r.err, `[WINDOW_NOT_YESTERDAY] ${c.label}: the platform has data up to 2026-09-27; the 近30天 window is 2026-08-29 … 2026-09-27 — yesterday's data (2026-09-28) is not ready yet\n`);
        });

        test(`${name}: with a last day with data of yesterday the request is byte-for-byte the one sent before the configuration was read - the same URL and the same headers - and the run is silent`, async () => {
            const fake = fakeTransport(c.answer, { picker: true });
            const r = await go([], fake);
            assert.equal(r.code, 0, r.err);
            assert.deepEqual(pathsOf(fake.order), [RANGE, c.path]);
            assert.equal(fake.sent[0].url, c.before);
            assert.equal(fake.sent[0].method, 'GET');
            assert.equal(fake.sent[0].body, null);
            assert.deepEqual(fake.sent[0].headers, c.headers, 'the configuration read carries Agw-Js-Conv alone, as the captured one did; the request keeps the headers it always had');
            assert.equal(r.err, '');
            assert.deepEqual(r.json().window, WINDOW_USUAL);
            // the picker's own rule when the configuration has no entry for 近30天: the 30 days ending the last day with data - the same window
            const bare = fakeTransport(c.answer, { picker: { config: pickerConfig({ without: [23] }) } });
            const b = await go([], bare);
            assert.equal(bare.sent[0].url, c.before);
            assert.equal(b.json().window.from, 'max_date − 29 days');
        });

        test(`${name} over HTTP: the configuration is read first through fetch in the picker's form, then the request with its window; the configuration is one platform request more`, async () => {
            const file = sessionAt(['compass']);
            const extra = { commands: { compass: { [c.command]: c.mod } }, now: NOW };
            const early = fakeFetch(withPickerFetch(() => c.answer(), () => pickerConfig({ latest: LATEST_EARLY })));
            const r = await runHttpMain(['compass', c.command, ...c.argv, '--transport', 'http', '--session-file', file], { fetch: early, extra });
            assert.equal(r.code, 0, r.err);
            assert.deepEqual(early.calls.map((x) => new URL(x.url).pathname), [RANGE, c.path]);
            assert.deepEqual([...new URL(early.calls[0].url).searchParams], [['data_type', c.picker.biz], ['path', c.picker.path]]);
            assert.equal(new URL(early.calls[1].url).searchParams.get('end_date'), '2026/09/27 00:00:00');
            assert.equal(r.json().transport.kind, 'http');
            assert.equal(r.json().transport.platformRequests, 2, 'the configuration read is one request more than the page\'s request alone');
            assert.match(r.err, /\[WINDOW_NOT_YESTERDAY\]/);
            const wall = fakeFetch(withPickerFetch(() => { throw new Error('must not send'); }, () => new Response(JSON.stringify({ st: 1, msg: 'too many requests' }), { status: 429, headers: { 'content-type': 'application/json' } })));
            const w = await runHttpMain(['compass', c.command, ...c.argv, '--transport', 'http', '--session-file', file], { fetch: wall, extra });
            assert.equal(w.code, 76, w.err);
            assert.equal(dataCalls(wall).length, 0);
            assert.equal(wall.calls.length, 1, 'a wall on the configuration: nothing is asked after it, nothing is retried');
        });
    }
}
