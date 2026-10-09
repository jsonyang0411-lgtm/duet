// `compass promotion-review`: the shop's participation in the platform's promotions (大促) over the year — what it took part in, what it sold there, the
// daily curve and the list of promotions — 罗盘 营销 › 活动分析 › 活动复盘 (page /shop/activity-analysis; CP-11). Read only. Four GETs the page makes, read together
// (--part picks one).
//
// The requests, as the page sends them (captured 2026-09-28; the four carry no date: they are the platform's year view as of now):
//   index       GET /compass_api/shop/promotion/promotion_review/participate_index          no query
//   overview    GET /compass_api/shop/promotion/promotion_review/participate_overview       no query
//   trend       GET /compass_api/shop/promotion/promotion_review/participate_trend          index_name pay_amt
//   activities  GET /compass_api/shop/promotion/promotion_review/year_promotion_product_list index_name pay_amt
// (index_name pay_amt is the only value seen; the trend answer carries all three indicators whatever it says.)
//
// Answers seen (2026-09-28): every one has the gateway's status block BaseResp { StatusCode 0, StatusMessage "" } beside st 0. index and overview are cards of ONE row
//   { data: [{ cell_info: { <name>: { <name>_index_values: { cell_type 2, children: [], index_values } } } }], meta: [{ index_name, index_display, index_tip, children }] }:
//   index has pay_amt (unit 3, fen), pay_cnt and prod_show_cnt (unit 5, count), each with extra_value { promotion_incr_ratio (unit 4, a fraction), promotion_incr_value (the
//   value's own unit) } — the platform's names for the increment the promotions brought (as on the activity list); overview has apply_activity_cnt, apply_live_cnt and
//   apply_product_cnt (unit 5, count; the page's labels are in meta). trend is the same card shape with one chart per indicator, `<name>_chart` { chart { axis_config,
//   axis_data: { <name>: [{ index_name, x_str "YYYY/MM/DD", y, extra: {} }] }, unit_type } }: DAILY points on consecutive days, ascending, ending yesterday for pay_amt; the
//   three series had DIFFERENT lengths in the capture (pay_amt longer than the other two, all from the same first day), so no length is asserted. activities is a list
//   [{ activity_id (14 digits, text), activity_name, start_date, end_date (10-digit numbers: read as epoch seconds, start <= end on every row), product_cnt, product_list: [] }]:
//   the list of promotions the shop can review; the product lists were EMPTY in the capture, so what an element looks like is not known (--raw keeps them).
//
// Not seen: an empty activity list, a card without a row, a chart without points, non-empty product lists, another index_name. HTTP form: not yet checked.

import { usageError } from '../../errors.mjs';
import { readJson, rowsField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import {
    READ_HELP, READ_OPTIONS, epochSeconds, isObject, mismatch, needBaseResp, needId, needInteger, needString, unitLabel,
} from './analysis-common.mjs';
import { APP_HEADERS, chartOf } from './common.mjs';
import { promiseCards } from './promise-common.mjs';

export const PATHS = Object.freeze({
    index: '/compass_api/shop/promotion/promotion_review/participate_index',
    overview: '/compass_api/shop/promotion/promotion_review/participate_overview',
    trend: '/compass_api/shop/promotion/promotion_review/participate_trend',
    activities: '/compass_api/shop/promotion/promotion_review/year_promotion_product_list',
});
export const QUERIES = Object.freeze({ index: {}, overview: {}, trend: { index_name: 'pay_amt' }, activities: { index_name: 'pay_amt' } });
const PARTS = Object.freeze({ index: 'index', overview: 'overview', trend: 'trend', activities: 'activities' });
const LABELS = Object.freeze({ index: '罗盘大促复盘参与指标', overview: '罗盘大促复盘参与概览', trend: '罗盘大促复盘参与趋势', activities: '罗盘大促复盘活动列表' });

export const options = { part: { type: 'string' }, ...READ_OPTIONS };

export const help = `dy compass promotion-review — 罗盘 活动复盘: participation in the platform's promotions over the year (read only)

  --part <p>           read only one of the four: index | overview | trend | activities (default: all four, four requests)
${READ_HELP}
No window: the four requests carry no date (the platform's year view as of now); the trend and the activity list carry index_name pay_amt, the only value seen.
Result (only the parts read):
  index       { indicators: [{ indicator, label, value, unit, unitCode, changeRatio, extra }] } — pay_amt (fen = 分, the page shows 元 = / 100), pay_cnt and prod_show_cnt
              (count); extra.promotion_incr_ratio (a fraction) and extra.promotion_incr_value are the platform's names for the increment the promotions brought
              (as { value, unit, unitCode }; meanings not established beyond the names)
  overview    { indicators } — apply_activity_cnt, apply_live_cnt, apply_product_cnt (counts; the page's own labels come with each)
  trend       { series: [{ indicator, label, unit, unitCode, points: [{ date (YYYY-MM-DD), label (the platform's YYYY/MM/DD), value }] }] } — DAILY points, ascending
  activities  { activities: [{ activityId, name, startTimestamp, startDate, endTimestamp, endDate (the platform's 10-digit numbers read as epoch seconds, Beijing time;
              not compared with the page), productCount, productsListed }] } — the product lists themselves stayed empty in the capture and are not projected
A unit-none cell has no figure (null, never 0). Every answer must carry the gateway's status block with code 0. An empty activity list is an empty list.
Not verified: the page's display, an empty list, non-empty product lists, other index_name values, the HTTP form.
`;

/** The participation cards (index, overview): the indicators of one answer, without charts. Exported for tests. */
export function participationCards(json, what) {
    needBaseResp(json, what);
    return { indicators: promiseCards(json, what, null, { charts: false }).indicators.map(({ trend, ahead, benchmark, valueRatio, ...i }) => i) };
}

const dayOf = (label, what) => {
    const m = /^(\d{4})\/(\d{2})\/(\d{2})$/.exec(typeof label === 'string' ? label : '');
    if (m === null) throw mismatch(what, `a point label is not YYYY/MM/DD (${JSON.stringify(String(label).slice(0, 20))})`);
    return `${m[1]}-${m[2]}-${m[3]}`;
};

/** The trend: one daily series per indicator meta names. Exported for tests. */
export function trendSeries(json, what) {
    needBaseResp(json, what);
    const rows = rowsField(json, 'data', what);
    if (rows.length !== 1 || !isObject(rows[0]) || !isObject(rows[0].cell_info)) throw mismatch(what, '"data" is not one row with a cell_info');
    const meta = rowsField(json, 'meta', what, { id: 'index_name' });
    const names = meta.map((m) => m.index_name);
    if (new Set(names).size !== names.length) throw mismatch(what, '"meta" names an indicator twice');
    const keys = Object.keys(rows[0].cell_info);
    if (keys.length !== names.length || keys.some((k) => !names.includes(k))) throw mismatch(what, 'meta and the row disagree on the indicators');
    return {
        series: meta.map((m) => {
            const name = m.index_name;
            const w = `${what} ${name}`;
            const holder = rows[0].cell_info[name]?.[`${name}_chart`];
            if (!isObject(holder) || !isObject(holder.chart)) throw mismatch(w, `no "${name}_chart" chart`);
            const chart = chartOf({ unify_chart_info: holder.chart }, w);
            const series = chart.series.find((s) => s.name === name);
            if (!series) throw mismatch(w, `the chart has no series named ${name}`);
            const points = series.points.map((p) => ({ date: dayOf(p.label, w), label: p.label, value: p.value }));
            for (let i = 1; i < points.length; i += 1) if (points[i].date <= points[i - 1].date) throw mismatch(w, `point ${i} is not after point ${i - 1}`);
            const label = typeof m.index_display === 'string' && m.index_display !== '' ? m.index_display : null;
            return { indicator: name, label, unit: series.unitCode === null ? null : unitLabel(series.unitCode), unitCode: series.unitCode, points };
        }),
    };
}

/** The list of promotions. Exported for tests. */
export function activityList(json, what) {
    needBaseResp(json, what);
    const list = rowsField(json, 'data', what);
    const seen = new Set();
    const activities = list.map((a, i) => {
        const w = `${what} row ${i}`;
        if (!isObject(a)) throw mismatch(w, 'the row is not an object');
        const id = needId(a.activity_id, w, 'activity_id');
        if (seen.has(id)) throw mismatch(what, `activity ${id} is listed twice`);
        seen.add(id);
        if (!Array.isArray(a.product_list)) throw mismatch(w, '"product_list" is not a list');
        const start = epochSeconds(a.start_date, w, 'start_date');
        const end = epochSeconds(a.end_date, w, 'end_date');
        return {
            activityId: id, name: needString(a, 'activity_name', w),
            startTimestamp: a.start_date, startDate: start === null ? null : start.slice(0, 10), endTimestamp: a.end_date, endDate: end === null ? null : end.slice(0, 10),
            productCount: needInteger(a, 'product_cnt', w), productsListed: a.product_list.length,
        };
    });
    return { activities };
}

const READERS = Object.freeze({
    index: (json) => participationCards(json, LABELS.index),
    overview: (json) => participationCards(json, LABELS.overview),
    trend: (json) => trendSeries(json, LABELS.trend),
    activities: (json) => activityList(json, LABELS.activities),
});

export async function run(opts, ctx) {
    if (opts.part !== undefined && !(typeof opts.part === 'string' && Object.hasOwn(PARTS, opts.part))) {
        throw usageError(`--part must be one of: ${Object.keys(PARTS).join(', ')} (got "${String(opts.part).slice(0, 40)}")`);
    }
    const site = SITES.compass;
    const wanted = Object.keys(PARTS).filter((p) => opts.part === undefined || opts.part === p);
    const t = await makeTransport(site, opts, ctx);
    try {
        const got = {};
        const raw = {};
        for (const part of wanted) {
            const json = await readJson(t, site, buildRequest({ site, path: PATHS[part], query: QUERIES[part], headers: APP_HEADERS }), { what: LABELS[part] });
            got[part] = READERS[part](json);
            raw[part] = json;
        }
        return { result: { site: site.id, command: 'promotion-review', ...(opts.raw ? { response: raw } : got) } };
    } finally {
        t.close();
    }
}
