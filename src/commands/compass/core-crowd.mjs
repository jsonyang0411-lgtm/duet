// `compass core-crowd`: the shop's CORE CROWD (核心人群) — how many people are at each stage from seeing a product to joining the fan group, what a visitor is worth, and what the
// crowd looks like (sex, age, hours, consumption level, provinces, category preferences) — 罗盘 人群 › 核心人群 (page /shop/core-users; CP-10). Read only. Aggregate figures of a
// crowd, never individual buyers. Two GETs the page makes (--part picks one).
//
// The requests, as the page sends them (captured 2026-09-28; both on the page /shop/core-users; the page's default view, nothing was selected):
//   overview  GET /business_api/shop/user_ans/core_crowd     pay_account_type all, fans_account_type official, index_selected product_show, date_type 23, begin_date, begin_date_format
//   features  GET /business_api/shop/crowd/analysis/feature  user_scope pay, user_type product_show, account_type all, date_type 23, begin_date
// Headers: `Agw-Js-Conv: str` (the captured requests of both endpoints carry it and no x-e2e-platform; analysis-common.mjs CONV_HEADERS says what it is).
// begin_date is a 10-digit number of epoch seconds at 00:00 UTC of the Beijing date of the capture day's yesterday (every captured request: divisible by 86400, the day before the capture day; the date the command sends is the page's last day with data, below);
// begin_date_format (overview only) is the same instant written in +08:00 ("YYYY-MM-DDT08:00:00+08:00"; it equalled begin_date on all three captured requests). 23 is the code of
// "近30天" on the other 罗盘 pages (common.mjs WINDOWS); what it does together with ONE begin_date on these two endpoints (the 30 days ending there? the 30 days after?) is NOT
// established: the page's request is copied and its meaning is not claimed. The words all / official / product_show / pay are the page's default selections; no other value has been
// seen sent, so no option offers one.
//
// Answers seen (2026-09-28): { st: 0, msg: "", data } — no other code. Units are STRINGS here (price, number, ratio): the front end's own enums pair them with the numeric codes
//   (string 1, time 2, price 3, ratio 4, number 5, nan 6; the bundles' `d.PRICE="price"` next to `_[_.PRICE=3]`), so "price" is the same fen as unit 3 elsewhere in 罗盘.
//   core_crowd data: { index_selected: ["product_show"] (the request's stage, echoed), data_head: [9 × { index_name, index_display (the page's text), value { value, unit "number" },
//     change_value { value, unit "number" }, index_tip }], data: { uv_value { value, unit "price" }, order_ratio { value (a fraction), unit "ratio" }, trend { unit: { product_show:
//     "number" }, value: [{ x "MM/DD", y: { product_show: n } }] } (5 points, consecutive ascending days), feature_overview: [{ icon, category, name, rate { value, unit "ratio" } }]
//     (4 entries, icon empty), flow_data { index_name, index_display, flow_num_list: [{ index_name, index_display, flow_num, flow_dir }] } } } — the nine heads are the crowd stages by
//     their platform names (product_show, product_click, first_pay, repay, touch, interest, new, loyal, fans_group); what each stage counts is the page's own definition (index_tip)
//     and is not established here. flow_dir was -1 on all three entries (what a direction of -1 means is not established).
//   feature data: { feature_overview: [5 × { icon, category, name, rate { value, unit "ratio" } }], sex_dis [{ name, value }], age_dis, time_dis (24 hourly entries "HH:00"), consumer_dis,
//     province_dis [{ name, value, amount }], category_prefer, first_prefer } — in every distribution the values were fractions between 0 and 1 and summed to 1; the sum is not
//     asserted (a list cut to its top entries would not sum to 1), the range is.
//
// The begin_date is the page's data range's last day with data, not the clock's yesterday (CHANGED 2026-10-10). The page's date control is labelled 「数据时间」 (data time), has tabType YESTERDAY, and gets its range
// from GET /business_api/common/data_range with data_type 106 - NOT the data_range_v2 picker the other 罗盘 pages use (shop_crowd/static/js/async/shop_core_users.e61774c1.js: getTimeRange = data_range({ data_type: 106 });
// the control, async/6389.ba45a89f.js, reads { start: data.min_date, end: data.max_date } and offers `end` as the date; its tooltip: 「如果数据时间早于选中的日期范围，说明最新数据仍在努力产出中」). The capture asks it once,
// before both parts (core-users.json, 2026-09-28: record 81, then core_crowd 85 and feature 88; the header Agw-Js-Conv alone, no path), and checked against the capture - booleans, no value printed - the begin_date
// of BOTH requests equals the answer's max_date, both min_date and max_date are at 00:00 UTC, and begin_date_format is that instant written in +08:00. So the page's begin_date is the last day with data, which is usually
// yesterday and, in the early hours, the day before. This command used to send yesterday by the clock; at 02:38 on 2026-10-10 `dy compass core-crowd` with no arguments was ACCEPTED (exit 0) with begin_date =
// 2026-10-09, a day after the last day with data the other pages' configurations gave (2026-10-08, read at 02:44 from the data_range_v2 pickers; THIS page's own range, read at 03:46, said max_date 2026-10-08 too): accepted, not shown to be what the page
// asks - the figures it returned for that date were not compared with the page's. The command now reads the data range first and alone, once for both parts, and takes begin_date from its max_date (answer:
// { st, msg, data: { min_date, max_date } }; max_date must be a day at 00:00 UTC, as every captured one was, and not 0: with no last day the page has no date to ask with, and neither has this command). When it is
// not yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]), and the result's begin says it too (latestDate, endsYesterday, from). A data range that cannot be read (a platform error, a verification
// wall 76, a login that is gone 77, another shape) ends the run before the first part, with its own error: nothing falls back to "yesterday" and nothing is retried.
// This endpoint is none of the three the foundation's date-windows.mjs names (PICKER_ENDPOINTS: data_range_v2, date_range_v3, live_rank/data_range) and its answer is another shape, so the command reads it itself (crowdRange and pageBegin
// below, with their own contract check): nothing of it is in a shared file.
// SEEN LIVE (2026-10-10, the main window, read only, page transport, default arguments): this page's data range was read at 03:46 (GET data_range with data_type 106, one request, the header
// Agw-Js-Conv alone, st 0): the answer was { min_date, max_date } only - another shape than the data_range_v2 contract - with max_date 2026-10-08. At 03:52 the command was still the one that sent yesterday by the clock
// (begin_date 2026-10-09, accepted, as at 02:38); with the data range read first it exited 0 at 04:08.
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 51): the data range's last
// day with data (max_date) was 2026-10-09 - the day the command sends as begin_date - and the command exited 0 with endsYesterday true and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the data range read first was made on 2026-10-10); what date_type 23 does with that begin_date (still not established); the rows against the page's display; the HTTP form of the data range read.
//
// Not seen: an empty distribution, another stage, account type or date type, a crowd too small for the platform to show. HTTP form: not yet checked.

import { usageError } from '../../errors.mjs';
import { readJson, rowsField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import {
    CONV_HEADERS, READ_HELP, READ_OPTIONS, beijingDate, isObject, mismatch, needInteger, needNumber, needObject, needString, stringFigure, stringUnit,
} from './analysis-common.mjs';
import { todayOf } from './common.mjs';

/** The page's 「数据时间」 control's request: GET /business_api/common/data_range with data_type 106 - its answer { data: { min_date, max_date } } is the range the page offers; max_date is the begin_date it sends. */
export const RANGE_PATH = '/business_api/common/data_range';
export const RANGE_DATA_TYPE = '106';
const RANGE_WHAT = `罗盘核心人群 date range (data_range, data_type ${RANGE_DATA_TYPE})`;

export const PATHS = Object.freeze({ overview: '/business_api/shop/user_ans/core_crowd', features: '/business_api/shop/crowd/analysis/feature' });
const PARTS = Object.freeze({ overview: 'overview', features: 'features' });
const LABELS = Object.freeze({ overview: '罗盘核心人群概览', features: '罗盘核心人群画像' });
/** The stage the page selects by default (index_selected of the overview, user_type of the features). */
export const STAGE = 'product_show';

export const options = { part: { type: 'string' }, ...READ_OPTIONS };

export const help = `dy compass core-crowd — 罗盘 核心人群: the crowd's stages, what a visitor is worth and the crowd's profile (read only)

Aggregate figures of the crowd, never individual buyers.
  --part <p>           read only one of the two: overview | features (default: both, two requests)
${READ_HELP}
The requests are the page's default view (all accounts, the stage product_show, date_type 23 and begin_date as the page sends it); what date_type 23 with one begin_date covers is not established, and no
other selection has been seen sent, so none is offered. begin_date is the page's data time: the last day with data (max_date) of the page's own data range, read first, alone and once for both parts
(GET ${RANGE_PATH}?data_type=${RANGE_DATA_TYPE}) - usually yesterday, Beijing time; in the early hours the day before. The clock does not decide: found live at 02:38 on 2026-10-10 this command, which sent
yesterday by the clock (2026-10-09), was accepted; the other 罗盘 pages' ranges read at 02:44 said their last day with data was 2026-10-08, and this page's own range (data_type 106; { min_date, max_date } only), read at 03:46, said max_date 2026-10-08 too; with the data range read first the command exited 0 at 04:08 (read only, page transport, default
arguments). When begin_date is not yesterday
(Beijing) one note says so on stderr — [WINDOW_NOT_YESTERDAY], before the first part — and the result's begin says it too. A data range that cannot be read (an error, a verification wall, a login that is gone,
another shape, no last day with data) ends the run before the first part, with its own error: nothing falls back to "yesterday" and nothing is retried.
Result (only the parts read):
  begin     { date (the date sent as begin_date: the page's last day with data), timestamp (the epoch seconds sent), latestDate (the same day), endsYesterday (whether it is yesterday, Beijing), from ("data_range max_date") }
  overview  { heads: [{ indicator, label, value { value, unit, unitCode }, change { value, unit, unitCode }, tip }] (nine crowd stages by their platform names; label and tip are the
              page's own text), uvValue { value, unit, unitCode } (fen), orderRatio (a fraction), trend { unit: { <indicator>: { unit, unitCode } }, points: [{ label (MM/DD), values }] },
              features: [{ category, name, rate }], flow { indicator, label, stages: [{ indicator, label, count, direction }] } }
  features  { features: [{ category, name, rate }], sex, age, time, consumer, categoryPrefer, firstPrefer ([{ name, share }]), province ([{ name, share, amount }]) } — a share is a
              fraction between 0 and 1 (they summed to 1 in the capture; the sum is not asserted)
Units: the platform's strings price / number / ratio, named fen / count / ratio (price = 分, the page shows 元 = / 100). Not compared with the page's display.
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 51): the data range's
last day with data (max_date) was 2026-10-09 - the day the command sends as begin_date -; exit 0 with endsYesterday true and no [WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display (no row was compared with it), the meaning of begin_date with date_type 23, empty distributions, other selections, other days than those runs, the HTTP form of the data range read.
`;

/** The Beijing date of yesterday for a run's clock, as the page's begin_date: the date, epoch seconds at 00:00 UTC of that date, and the same instant in +08:00. */
export function crowdBegin(ctx) {
    const date = beijingDate(-1, Date.parse(`${todayOf(ctx)}T12:00:00+08:00`));
    return { date, seconds: Date.parse(`${date}T00:00:00Z`) / 1000, format: `${date}T08:00:00+08:00` };
}

/**
 * The page's data range as the begin_date it offers: from one GET data_range answer { st, msg, data: { min_date, max_date } } the last day with data (max_date, epoch seconds at 00:00 UTC - every captured answer's
 * was, both bounds), as { date (that UTC date), seconds, format (the same instant written in +08:00) }. Anything else is SCHEMA_MISMATCH: no `data`, a max_date that is missing, not a whole number, negative or not a whole
 * day, a min_date that is present and not a whole number of 0 or more, and max_date 0 - no last day with data: the page would have no date to ask with. Exported for tests.
 */
export function crowdRange(json, what = RANGE_WHAT) {
    const data = needObject(json, 'data', what);
    const max = needInteger(data, 'max_date', what);
    if (data.min_date !== undefined && data.min_date !== null) {
        const min = needInteger(data, 'min_date', what);
        if (min < 0) throw mismatch(what, '"min_date" is negative');
    }
    if (max === 0) throw mismatch(what, 'the data range has no last day with data (max_date is 0), so the page would have no date to ask with');
    if (max < 0 || max % 86400 !== 0) throw mismatch(what, '"max_date" is not a whole day at 00:00 UTC (the captured one was)');
    const date = new Date(max * 1000).toISOString().slice(0, 10);
    return { date, seconds: max, format: `${date}T08:00:00+08:00` };
}

/**
 * The begin_date of a run: the page's data range read once on `t` (alone, before any part), its last day with data. One note on stderr through ctx.note when that day is not yesterday (Beijing; the injected
 * clock of a test, else the real one) - most often because the platform has not got yesterday's data yet. Answers { date, seconds, format, latestDate, endsYesterday, from }.
 */
async function pageBegin(t, site, ctx) {
    const json = await readJson(t, site, buildRequest({ site, path: RANGE_PATH, query: { data_type: RANGE_DATA_TYPE }, headers: CONV_HEADERS }), { what: RANGE_WHAT });
    const range = crowdRange(json);
    const yesterday = crowdBegin(ctx).date;
    const endsYesterday = range.date === yesterday;
    if (!endsYesterday) {
        const why = range.date < yesterday ? `yesterday's data (${yesterday}) is not ready yet` : `it is after yesterday (${yesterday})`;
        ctx?.note?.(`[WINDOW_NOT_YESTERDAY] 罗盘核心人群: the platform has data up to ${range.date}; begin_date is ${range.date} — ${why}`);
    }
    return { ...range, latestDate: range.date, endsYesterday, from: 'data_range max_date' };
}

function featureList(d, what) {
    return rowsField(d, 'feature_overview', what).map((f, i) => {
        const w = `${what} feature_overview[${i}]`;
        if (!isObject(f)) throw mismatch(what, `feature_overview[${i}] is not an object`);
        return { category: needString(f, 'category', w), name: needString(f, 'name', w), rate: stringFigure(f.rate, `${w} rate`, 'ratio').value };
    });
}

/** The core_crowd answer, checked against the contract above. Exported for tests. */
export function crowdOverview(json, what = LABELS.overview) {
    const data = needObject(json, 'data', what);
    if (!Array.isArray(data.index_selected) || data.index_selected.length !== 1 || data.index_selected[0] !== STAGE) {
        throw mismatch(what, `"index_selected" does not echo the requested stage "${STAGE}"`);
    }
    const heads = rowsField(data, 'data_head', what).map((h, i) => {
        const w = `${what} data_head[${i}]`;
        if (!isObject(h)) throw mismatch(what, `data_head[${i}] is not an object`);
        return {
            indicator: needString(h, 'index_name', w), label: needString(h, 'index_display', w), value: stringFigure(h.value, `${w} value`), change: stringFigure(h.change_value, `${w} change_value`),
            tip: needString(h, 'index_tip', w),
        };
    });
    if (heads.length === 0) throw mismatch(what, '"data_head" lists no stage (an empty crowd card is not "no data")');
    const names = heads.map((h) => h.indicator);
    if (new Set(names).size !== names.length) throw mismatch(what, '"data_head" lists a stage twice');
    const d = needObject(data, 'data', what);
    const trend = needObject(d, 'trend', what);
    const units = needObject(trend, 'unit', `${what} trend`);
    const points = rowsField(trend, 'value', `${what} trend`).map((p, i) => {
        const w = `${what} trend point ${i}`;
        if (!isObject(p) || typeof p.x !== 'string' || !/^\d{2}\/\d{2}$/.test(p.x)) throw mismatch(w, 'has no MM/DD label');
        const y = needObject(p, 'y', w);
        for (const [k, v] of Object.entries(y)) {
            if (!Object.hasOwn(units, k)) throw mismatch(w, `y.${k} has no unit in "trend.unit"`);
            if (typeof v !== 'number' || !Number.isFinite(v)) throw mismatch(w, `y.${k} is not a number`);
        }
        return { label: p.x, values: { ...y } };
    });
    if (new Set(points.map((p) => p.label)).size !== points.length) throw mismatch(what, '"trend" has two points with one label');
    const flow = needObject(d, 'flow_data', what);
    return {
        heads,
        uvValue: stringFigure(d.uv_value, `${what} uv_value`, 'price'),
        orderRatio: stringFigure(d.order_ratio, `${what} order_ratio`, 'ratio').value,
        trend: { unit: Object.fromEntries(Object.entries(units).map(([k, u]) => [k, stringUnit(u, `${what} trend unit ${k}`)])), points },
        features: featureList(d, what),
        flow: {
            indicator: needString(flow, 'index_name', `${what} flow_data`), label: needString(flow, 'index_display', `${what} flow_data`),
            stages: rowsField(flow, 'flow_num_list', `${what} flow_data`).map((s, i) => {
                const w = `${what} flow_data[${i}]`;
                if (!isObject(s)) throw mismatch(what, `flow_num_list[${i}] is not an object`);
                return { indicator: needString(s, 'index_name', w), label: needString(s, 'index_display', w), count: needNumber(s, 'flow_num', w), direction: needInteger(s, 'flow_dir', w) };
            }),
        },
    };
}

function distribution(d, key, what, { amount = false } = {}) {
    const list = rowsField(d, key, what).map((x, i) => {
        const w = `${what} ${key}[${i}]`;
        if (!isObject(x)) throw mismatch(what, `${key}[${i}] is not an object`);
        const share = needNumber(x, 'value', w);
        if (share < 0 || share > 1) throw mismatch(w, 'a share is not a fraction between 0 and 1');
        return { name: needString(x, 'name', w), share, ...(amount ? { amount: needInteger(x, 'amount', w) } : {}) };
    });
    if (new Set(list.map((x) => x.name)).size !== list.length) throw mismatch(what, `"${key}" lists a name twice`);
    return list;
}

/** The crowd/analysis/feature answer, checked against the contract above. Exported for tests. */
export function crowdFeatures(json, what = LABELS.features) {
    const d = needObject(json, 'data', what);
    return {
        features: featureList(d, what),
        sex: distribution(d, 'sex_dis', what), age: distribution(d, 'age_dis', what), time: distribution(d, 'time_dis', what), consumer: distribution(d, 'consumer_dis', what),
        categoryPrefer: distribution(d, 'category_prefer', what), firstPrefer: distribution(d, 'first_prefer', what), province: distribution(d, 'province_dis', what, { amount: true }),
    };
}

const READERS = Object.freeze({ overview: crowdOverview, features: crowdFeatures });

export async function run(opts, ctx) {
    if (opts.part !== undefined && !(typeof opts.part === 'string' && Object.hasOwn(PARTS, opts.part))) {
        throw usageError(`--part must be one of: ${Object.keys(PARTS).join(', ')} (got "${String(opts.part).slice(0, 40)}")`);
    }
    const site = SITES.compass;
    const wanted = Object.keys(PARTS).filter((p) => opts.part === undefined || opts.part === p);
    const t = await makeTransport(site, opts, ctx);
    try {
        // the page's 「数据时间」 control reads its range first and the parts wait for the date it gives: so does this command - one read, alone, before the first part
        const begin = await pageBegin(t, site, ctx);
        const seconds = String(begin.seconds);
        const queries = {
            overview: {
                pay_account_type: 'all', fans_account_type: 'official', index_selected: STAGE, date_type: '23', begin_date: seconds, begin_date_format: begin.format,
            },
            features: { user_scope: 'pay', user_type: STAGE, account_type: 'all', date_type: '23', begin_date: seconds },
        };
        const got = {};
        const raw = {};
        for (const part of wanted) {
            const json = await readJson(t, site, buildRequest({ site, path: PATHS[part], query: queries[part], headers: CONV_HEADERS }), { what: LABELS[part] });
            got[part] = READERS[part](json, LABELS[part]);
            raw[part] = json;
        }
        return {
            result: {
                site: site.id, command: 'core-crowd',
                begin: { date: begin.date, timestamp: begin.seconds, latestDate: begin.latestDate, endsYesterday: begin.endsYesterday, from: begin.from },
                ...(opts.raw ? { response: raw } : got),
            },
        };
    } finally {
        t.close();
    }
}
