// Helpers for the tests of the 罗盘 commands that read their date picker's configuration first (GET /compass_api/config_center/data_range_v2, or one of its two siblings, see below) and take
// their window from it (src/commands/compass/picker-window.mjs). Not a test file (no ".test." in the name). Every date and name here is made up; the shape of the configuration is the one the real
// platform answered for all 38 pickers it was asked about at 02:44 on 2026-10-10 (read only, page transport, `compass date-windows`; the main window's facts file of that night,
// compass-night-windows-facts.md, kept outside the repository, section 1): data_range_map with the keys 2, 3, 4, 5, 6, 7, 8, 21, 22, 23, 24, 29 — dates in epoch seconds at 00:00 Beijing time, max_range 0 — an entry for 近7天 (21)
// and one for 近30天 (23) that are exactly the 7 / 30 days ending max_date, none for 近1天 (20); and the same lists and max_date the older tests built (compass-product-list-fixtures.mjs).
// The two sibling endpoints (GET /compass_api/config_center/date_range_v3 and GET /compass_api/shop/live/live_rank/data_range, section 5 of the same facts file) answer the same shape; the one thing in it
// that differs is which date types have an entry (date_range_v3 has one for 近1天, 20: pickerConfig({ own: { 20: { from, to } } }); live_rank/data_range has one for 1 and none for 20, as pickerConfig has).
//
// What a test of a converted command does with it (see test/compass-trade.test.mjs, test/compass-service-detail.test.mjs and test/compass-product.test.mjs for the three worked examples):
//   - pickerConfig({ latest }) is the platform's answer for a picker whose last day with data is `latest`;
//   - withPickerConfig(fake) makes a fake transport (any with a `make`) answer that configuration itself: the configuration requests never reach the fake's own `sent`, so a test written
//     before the command read the configuration keeps its indexes, and `fake.order` lists every request in the order it was made, configuration first - a request to any of the three endpoints is one;
//   - withPickerFetch(handler) does the same for a fetch stand-in (--transport http), and dataCalls(f) lists the calls that are not the configuration's;
//   - assertConfigRequest(req, picker) / expectedConfigRequest(picker) say what the page's request for the picker's endpoint is (the path, the query in the captured key order, the headers - literals here,
//     not read from src/commands/compass/date-windows.mjs, so a test pins the request and not the table);
//   - configFailures(label, { endpoint }) is the table of configurations that must end a run before any data request (the platform's refusal, a login answer, a wall, another shape …).

import assert from 'node:assert/strict';
import { beijingDate } from '../src/read.mjs';
import { RANGE, epochOf } from './compass-product-list-fixtures.mjs';

export { RANGE, epochOf };

/** The sibling endpoints of data_range_v2 a page's date picker may ask (captured 2026-09-28: settlement.json records 62 and 68, rank-video.json record 68). */
export const RANGE_V3 = '/compass_api/config_center/date_range_v3';
export const RANGE_LIVE_RANK = '/compass_api/shop/live/live_rank/data_range';
/** The paths of the three endpoints: a request to any of them is a date configuration request. */
export const CONFIG_PATHS = Object.freeze([RANGE, RANGE_V3, RANGE_LIVE_RANK]);

/** The clock all the 罗盘 tests use: 2026-09-29 10:00 in Beijing. Yesterday is then 2026-09-28. */
export const NOW = () => Date.parse('2026-09-29T10:00:00+08:00');
/** The last day with data in the usual (daytime) case: yesterday of NOW. */
export const LATEST_YESTERDAY = '2026-09-28';
/** The last day with data in the early hours, when yesterday's data is not out: two days before the day of NOW. */
export const LATEST_EARLY = '2026-09-27';

/** The Beijing day `n` days from `day`. */
export const addDays = (day, n) => beijingDate(n, Date.parse(`${day}T12:00:00+08:00`));

/**
 * The date configuration of a picker whose last day with data is `latest` (a Beijing day, or the number 0 for "none"). `today` is the day the platform's current_date names (default: the day
 * after `latest`; the real answer was midnight of the day it was asked on). `own` replaces data_range_map entries by date type: { 21: { from, to } } (Beijing days, or 0 for "not set");
 * `without` lists date types whose entry is left out (the picker then takes the days ending max_date). The entries of 21 / 22 / 23 / 24 / 29 are the 7 / 3 / 30 / 90 / 14 days ending `latest`
 * (as read at 02:44); the dates of 2 … 8 were not read — made up here, nothing depends on them.
 */
export function pickerConfig({ latest = LATEST_YESTERDAY, today = null, own = {}, without = [] } = {}) {
    const span = (days) => ({ from: addDays(latest, -(days - 1)), to: latest });
    const entries = latest === 0 ? {} : {
        2: span(365), 3: span(365), 4: span(365), 5: span(365), 6: span(30), 7: span(365), 8: span(7),
        21: span(7), 22: span(3), 23: span(30), 24: span(90), 29: span(14),
    };
    for (const type of without) delete entries[type];
    Object.assign(entries, own);
    return {
        st: 0, msg: '',
        data: {
            activity_info: [],
            common_use_type: [1, 20, 21, 23, 2],
            no_common_use_type: [3, 4, 5, 6, 7, 8, 22, 24, 29, 999],
            data_range_map: Object.fromEntries(Object.entries(entries).map(([type, r]) => [type, { min_date: epochOf(r.from), max_date: epochOf(r.to), max_range: 0 }])),
            max_date: epochOf(latest),
            current_date: epochOf(today ?? (latest === 0 ? LATEST_YESTERDAY : addDays(latest, 1))),
        },
    };
}

/** The path of a request (or of a recorded fetch call's url). */
export const pathOf = (req) => new URL(req.url).pathname;
export const pathsOf = (reqs) => reqs.map(pathOf);
export const isConfig = (req) => CONFIG_PATHS.includes(pathOf(req));

/**
 * Makes an existing fake transport answer the date configuration a command reads first, and records the order of the requests. `fake` is any object with a `make` that makes transports
 * with a `request(req)` (the shapes of compass-analysis-harness.mjs fakeTransport and of the local ones in the test files); it is changed in place and returned. A configuration request is
 * answered here and does not reach the fake's `sent`: `config` is an answer object, a text, or a function (req, n) => answer | text (default: pickerConfig(), whose last day with data is
 * yesterday of NOW), `status` the HTTP status. Afterwards:
 *   fake.order    every request of the runs, in the order they were made, configuration requests included (the request objects)
 *   fake.configs  the configuration requests only
 *   fake.sent     (the fake's own) the requests that were not configuration requests — what a test written before the conversion counted
 * A fake that was already wrapped answers `config` / `status` anew.
 */
export function withPickerConfig(fake, { config = null, status = 200 } = {}) {
    if (!fake.configAnswer) {
        fake.order = [];
        fake.configs = [];
        const make = fake.make;
        fake.make = (...args) => {
            const t = make(...args);
            const request = t.request.bind(t);
            t.request = async (req, ...rest) => {
                fake.order.push(req);
                if (!isConfig(req)) return request(req, ...rest);
                fake.configs.push(req);
                const { answer, code } = fake.configAnswer;
                const out = typeof answer === 'function' ? answer(req, fake.configs.length) : (answer ?? pickerConfig());
                return { sent: true, status: code, text: typeof out === 'string' ? out : JSON.stringify(out), responseURL: req.url, signing: {}, headerNames: [] };
            };
            return t;
        };
    }
    fake.configAnswer = { answer: config, code: status };
    return fake;
}

/** A fetch handler (fake-fetch style: ({ url }) => answer | Response) that answers the date configuration (default pickerConfig(); a function `(call) => answer | Response`, or an answer) and leaves the rest to `handler`. */
export const withPickerFetch = (handler, config = null) => (call) => {
    if (!CONFIG_PATHS.includes(call.url.pathname)) return handler(call);
    return typeof config === 'function' ? config(call) : (config ?? pickerConfig());
};
/** The calls of a fakeFetch that are not the configuration's (a call to any of the three endpoints is one). */
export const dataCalls = (f) => f.calls.filter((c) => !CONFIG_PATHS.includes(new URL(c.url).pathname));

const CONV = Object.freeze([['Agw-Js-Conv', 'str']]);
const APP = Object.freeze([['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']]);

/**
 * What the page sends to read the date configuration of `picker`, by the picker's endpoint (as captured 2026-09-28; the literals are the capture's, not read from date-windows.mjs): { path, query, headers } with
 * the query as [[key, value]] in the captured key order. The picker is { biz, path } (data_range_v2, the default: data_type then path, data_type alone when `path` is null; 31 pages), { endpoint: 'date_range_v3',
 * sceneKey } (scene_key alone; the 结算 page's two pickers, with BOTH x-e2e-platform and Agw-Js-Conv) or { endpoint: 'live_rank/data_range', biz, path } (data_type then path; the live rank board). `headers` replaces the
 * endpoint's usual ones (the 退款 page's data_type-only request also carried x-e2e-platform).
 */
export function expectedConfigRequest({ endpoint = 'data_range_v2', biz, path = null, sceneKey, headers = null }) {
    switch (endpoint) {
        case 'data_range_v2': return { path: RANGE, query: path === null ? [['data_type', biz]] : [['data_type', biz], ['path', path]], headers: headers ?? CONV };
        case 'date_range_v3': return { path: RANGE_V3, query: [['scene_key', sceneKey]], headers: headers ?? APP };
        case 'live_rank/data_range': return { path: RANGE_LIVE_RANK, query: [['data_type', biz], ['path', path]], headers: headers ?? CONV };
        default: throw new Error(`no such date configuration endpoint in the captures: ${endpoint}`);
    }
}

/**
 * The configuration request the picker's page sends, as captured (2026-09-28): GET, no body, the endpoint's path, the query in the captured key order and the headers the captured request carried
 * (expectedConfigRequest says which they are for each endpoint).
 */
export function assertConfigRequest(req, picker) {
    const want = expectedConfigRequest(picker);
    assert.equal(req.method, 'GET');
    assert.equal(req.body, null);
    const url = new URL(req.url);
    assert.equal(url.origin + url.pathname, `https://compass.jinritemai.com${want.path}`);
    assert.deepEqual([...url.searchParams], want.query, 'the captured key order');
    assert.deepEqual(req.headers, want.headers, 'the headers the captured requests carry');
}

/** "2026/09/27 00:00:00" (the form the pages write a day in a query) as 2026-09-27. */
export const dayOf = (stamp) => (typeof stamp === 'string' && stamp !== '' ? stamp.slice(0, 10).replace(/\//g, '-') : null);
/** The window a GET request carries in begin_date / end_date: { begin, end } as Beijing days (null for a key the request does not carry). */
export function datesOfQuery(req) {
    const q = new URL(req.url).searchParams;
    return { begin: dayOf(q.get('begin_date')), end: dayOf(q.get('end_date')) };
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Configurations that must end a run before any data request, each { config, status?, code, error }: the exit code and the error the run ends with (a regular expression over stderr).
 * `label` is the command's label (the words that lead its data request's errors; the configuration's errors lead with "<label> date configuration (<endpoint>)"; null: any label), `windowName`
 * the window the command asks for (近7天 …), `otherShape` an answer in the shape of the command's own data answer and `endpoint` the name of the endpoint the picker reads ('data_range_v2' by default,
 * 'date_range_v3', 'live_rank/data_range': the name the errors carry). These are the cases the product-list tests pinned (test/compass-product-list-window.test.mjs): none of them falls back to
 * "yesterday", none is retried.
 */
export function configFailures(label, { windowName = '近7天', otherShape = null, endpoint = 'data_range_v2' } = {}) {
    const what = `${label === null ? '.+?' : escape(label)} date configuration \\(${escape(endpoint)}\\)`;
    const broken = (fn) => { const c = pickerConfig(); fn(c); return c; };
    return {
        'a platform refusal': { config: { st: 7, msg: '测试拒绝' }, code: 1, error: new RegExp(`\\[PLATFORM_ERROR\\] ${what}: st 7 — 测试拒绝`) },
        'a login answer (the platform\'s words)': { config: { st: 1, msg: '请重新登录' }, code: 77, error: new RegExp(`\\[SESSION_EXPIRED\\] ${what}`) },
        'a login answer (code 10008)': { config: { code: 10008, msg: '登录信息已失效，请重新登录~' }, code: 77, error: new RegExp(`\\[SESSION_EXPIRED\\] ${what}`) },
        'a wall (HTTP 429)': { config: { st: 1, msg: 'too many requests' }, status: 429, code: 76, error: new RegExp(`\\[RISK_CONTROL\\] ${what}`) },
        'an empty body': { config: '', code: 1, error: new RegExp(`\\[SCHEMA_MISMATCH\\] ${what}: the answer is not JSON`) },
        'a body that is not JSON': { config: 'not json', code: 1, error: new RegExp(`\\[SCHEMA_MISMATCH\\] ${what}.*not JSON`) },
        ...(otherShape ? { 'an answer in the data request\'s shape': { config: otherShape, code: 1, error: new RegExp(`\\[SCHEMA_MISMATCH\\] ${what}`) } } : {}),
        'no data': { config: { st: 0, msg: '' }, code: 1, error: new RegExp(`\\[SCHEMA_MISMATCH\\] ${what}.*"data" is missing`) },
        'no data_range_map': { config: broken((c) => { delete c.data.data_range_map; }), code: 1, error: new RegExp(`\\[SCHEMA_MISMATCH\\] ${what}.*data_range_map`) },
        'no max_date': { config: broken((c) => { delete c.data.max_date; }), code: 1, error: new RegExp(`\\[SCHEMA_MISMATCH\\] ${what}.*max_date`) },
        'a max_date as text': { config: broken((c) => { c.data.max_date = '2026-09-28'; }), code: 1, error: new RegExp(`\\[SCHEMA_MISMATCH\\] ${what}.*max_date`) },
        'an entry whose range ends before it starts': {
            config: pickerConfig({ own: { 21: { from: '2026-09-28', to: '2026-09-20' }, 23: { from: '2026-09-28', to: '2026-09-20' }, 20: { from: '2026-09-28', to: '2026-09-20' } } }),
            code: 1, error: new RegExp(`\\[SCHEMA_MISMATCH\\] ${what}.*data_range_map\\.\\d+: the range starts \\(2026-09-28\\) after it ends \\(2026-09-20\\)`),
        },
        'no last day with data and no range of its own': {
            config: pickerConfig({ latest: 0 }), code: 1,
            error: new RegExp(`\\[SCHEMA_MISMATCH\\] ${what}: .*no last day with data \\(max_date is 0\\) and no range of its own for ${escape(windowName)}`),
        },
    };
}
