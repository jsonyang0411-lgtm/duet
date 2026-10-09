// `compass experience-score`: the shop's 体验分 (experience score) — the overall score, its sub-scores, and the 30-day score trend — 罗盘
// 体验 › 体验分 (page /shop/ecology/experience-score; CP-12). Two GETs the page makes, read together.
//
// The requests, as the page sends them (captured 2026-09-28; the answers of this family are not signed by the page, so no signature
// fields are involved; one capture each):
//   GET /governance/compass/getOverviewV10?module_id=500229&page_id=20906&exp_version=v10
//   GET /governance/compass/getTrendByVersion?module_id=500229&page_id=20906&trend_type=1&time=30&exp_version=v10
// module_id and page_id are the page's own identifiers (the same on every request of that page); exp_version v10 is what the page asked
// for after its version-switch call answered { switch_key: "v10", switch: true, preview: false } (GET getVersionSwitchInfo — NOT made
// here: a shop whose switch says otherwise was never seen, and what the page would ask then is unknown). trend_type 1 and time 30 are
// the only values seen.
//
// Answers seen: both carry { st: 0, code: 0, msg: "", data, page: 0, size: 0, total: 0 } (the code the envelope reader takes is `code`).
//   overview data: { category (text), industry_brand_type (int code), has_data, score_type (int code), done_info { update_time, done_date "YYYYMMDD" },
//     formal_score_info { experience_score, goods_score, logistics_score, service_score, bad_behavior_deduct_score, good_behavior_add_score — each
//     { score, rise_than_yesterday, is_mask_detail, weight } (the three sub-scores also carry intervene_label_info) —, score_five_info { score,
//     goods_score, logistics_score, service_score (floats), hundred_score, hundred_goods_score, hundred_logistics_score, hundred_service_score
//     (ints), promotion_protect }, final_score_range_type }, is_cross_border, has_exempt_orders, has_abnormal_orders }
//   trend data: { experience_score: [30 × { score, date "YYYYMMDD", shop_score_type }], begin_date "YYYY-MM-DD", current_date, has_data,
//     recent_30_avg_score, recent_14_avg_score, recent_7_avg_score }
// Cross-checks INSIDE the captures (booleans, no values): the overview's experience_score.score equals the trend's last point; done_date is the
// last point's date; rise_than_yesterday equals the last point minus the one before; the four hundred_* scores equal the four score fields;
// goods 0.6 + logistics 0.2 + service 0.2 weights sum to 1 and, with the behaviour add and deduct, the weighted sub-scores land within one
// point of the score. NOT established: the scale of score_five_info's floats (they are not hundred_* / 20), what recent_N_avg_score averages (it
// is not the mean of the last N points in the capture), the enumerations score_type, industry_brand_type, final_score_range_type and
// shop_score_type (codes only: their values in the captures are not recorded here), what has_exempt_orders / has_abnormal_orders / promotion_protect mean, and how the page displays any figure.
//
// THE SENTINEL -9999 is the front end's EMPTY_SCORE (analysis-common.mjs scoreValue): every score, rise, weight and average the page prints goes through it and -9999 prints as "-", so a
// -9999 in any of those fields is read as null ("no value"), never as a number. None of the three captures held one (they carried real scores).
// Every field the projection reads was present in the capture, so each is required: absent or of another type is SCHEMA_MISMATCH. An answer
// with has_data false was never seen — in the overview or in the trend: it is refused rather than guessed. The trend must hold exactly the 30
// points of the capture, one per day, from begin_date to current_date. The shop's own category text and the interventions labels of the
// sub-scores are left out of the projection (--raw keeps them); nothing in the projection identifies the shop.
//
// Not seen: has_data false, another exp_version, another trend_type / time, a shop with a preview score. HTTP form: not yet checked.

import { beijingTime, objectField, readJson, rowsField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { scoreValue } from './analysis-common.mjs';
import { mismatch } from './common.mjs';

export const PATHS = Object.freeze({ overview: '/governance/compass/getOverviewV10', trend: '/governance/compass/getTrendByVersion' });
const PAGE = Object.freeze({ module_id: '500229', page_id: '20906' });
export const QUERIES = Object.freeze({
    overview: Object.freeze({ ...PAGE, exp_version: 'v10' }),
    trend: Object.freeze({ ...PAGE, trend_type: '1', time: '30', exp_version: 'v10' }),
});

export const options = { ...TRANSPORT_OPTIONS, raw: { type: 'boolean' }, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass experience-score — 罗盘 体验分: the shop's experience score, its sub-scores and the 30-day trend (read only)

  --raw                keep the platform's two whole answers instead of the projected fields
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Two requests per run — the overview and the 30-day trend, as the page sends them (exp_version v10, trend_type 1, time 30: the only values seen;
the page's version-switch call is not made). Result:
  overview  hasData, scoreType, industryBrandType, finalScoreRangeType (the platform's codes; their meanings are not established), doneDate
            (the day the score is for), updateTime (the platform's number) and updatedAt (that number read as epoch seconds, Beijing time — the
            capture's value lands on the day after doneDate; not verified), isCrossBorder, hasExemptOrders, hasAbnormalOrders, and
            scores: experience (the overall score), goods, logistics, service, badBehaviorDeduct, goodBehaviorAdd — each { score,
            riseThanYesterday (points against the day before: in the capture it equals the last trend point minus the one before), isMaskDetail,
            weight (the weight of the score: 0.6 / 0.2 / 0.2 for goods / logistics / service in the capture) } — and scoreFiveInfo: the platform's
            score / goodsScore / logisticsScore / serviceScore (floats, scale not established) and hundredScore / hundredGoodsScore /
            hundredLogisticsScore / hundredServiceScore (ints; equal to the score fields above in the capture), promotionProtect.
  trend     beginDate, currentDate, hasData, recent7AvgScore, recent14AvgScore, recent30AvgScore (what they average is not established) and
            points: [{ date, score, shopScoreType (the platform's code) }] in the platform's order.
A score, rise, weight or average the platform gives as -9999 ("no value", printed as "-" by the page) is null here, never a number.
Nothing here identifies the shop (its category text and the sub-scores' intervention labels stay in --raw). An answer with has_data false, with a
missing field, or a trend that is not the 30 consecutive daily points from beginDate to currentDate is refused (SCHEMA_MISMATCH).
Not verified: the page's display of any figure, the enumerations above, other versions, the HTTP form.
`;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const whole = (v) => typeof v === 'number' && Number.isSafeInteger(v);

function need(obj, key, what, ok, kind) {
    const v = obj[key];
    if (!ok(v)) throw mismatch(what, `"${key}" is ${v === undefined ? 'missing' : 'not'} ${kind}`);
    return v;
}
const flag = (obj, key, what) => need(obj, key, what, (v) => typeof v === 'boolean', 'a boolean');
const integer = (obj, key, what) => need(obj, key, what, whole, 'a whole number');
/** A score-like number as the page prints it: the platform's -9999 ("no value", printed as "-") is null; see analysis-common.mjs scoreValue. */
const score = (obj, key, what) => scoreValue(obj?.[key], what, key);
/** The same for a score the platform gives as a whole number. */
function scoreInteger(obj, key, what) {
    const v = score(obj, key, what);
    if (v !== null && !whole(v)) throw mismatch(what, `"${key}" is not a whole number`);
    return v;
}

/** "20260928" as "2026-09-28"; anything else is a changed answer. */
function day(text, what, key) {
    if (typeof text !== 'string' || !/^\d{8}$/.test(text)) throw mismatch(what, `"${key}" is not a YYYYMMDD day`);
    return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`;
}

/** One { score, rise_than_yesterday, is_mask_detail, weight } block. */
function scoreBlock(info, key, what) {
    const w = `${what} ${key}`;
    const b = objectField(info, key, what);
    return { score: score(b, 'score', w), riseThanYesterday: score(b, 'rise_than_yesterday', w), isMaskDetail: flag(b, 'is_mask_detail', w), weight: score(b, 'weight', w) };
}

/** The overview of one getOverviewV10 answer (see the header). Exported for tests. */
export function overviewOf(json, what = '体验分概览') {
    const data = objectField(json, 'data', what);
    if (flag(data, 'has_data', what) === false) throw mismatch(what, '"has_data" is false, an answer nobody has seen (nothing is guessed from it)');
    const done = objectField(data, 'done_info', what);
    const info = objectField(data, 'formal_score_info', what);
    const five = objectField(info, 'score_five_info', what);
    const wf = `${what} score_five_info`;
    const updateTime = integer(done, 'update_time', `${what} done_info`);
    return {
        hasData: true,
        scoreType: integer(data, 'score_type', what),
        industryBrandType: integer(data, 'industry_brand_type', what),
        finalScoreRangeType: integer(info, 'final_score_range_type', `${what} formal_score_info`),
        doneDate: day(done.done_date, `${what} done_info`, 'done_date'),
        updateTime,
        updatedAt: beijingTime(updateTime),
        isCrossBorder: flag(data, 'is_cross_border', what),
        hasExemptOrders: flag(data, 'has_exempt_orders', what),
        hasAbnormalOrders: flag(data, 'has_abnormal_orders', what),
        scores: {
            experience: scoreBlock(info, 'experience_score', `${what} formal_score_info`),
            goods: scoreBlock(info, 'goods_score', `${what} formal_score_info`),
            logistics: scoreBlock(info, 'logistics_score', `${what} formal_score_info`),
            service: scoreBlock(info, 'service_score', `${what} formal_score_info`),
            badBehaviorDeduct: scoreBlock(info, 'bad_behavior_deduct_score', `${what} formal_score_info`),
            goodBehaviorAdd: scoreBlock(info, 'good_behavior_add_score', `${what} formal_score_info`),
        },
        scoreFiveInfo: {
            score: score(five, 'score', wf), goodsScore: score(five, 'goods_score', wf), logisticsScore: score(five, 'logistics_score', wf),
            serviceScore: score(five, 'service_score', wf), hundredScore: scoreInteger(five, 'hundred_score', wf), hundredGoodsScore: scoreInteger(five, 'hundred_goods_score', wf),
            hundredLogisticsScore: scoreInteger(five, 'hundred_logistics_score', wf), hundredServiceScore: scoreInteger(five, 'hundred_service_score', wf),
            promotionProtect: flag(five, 'promotion_protect', wf),
        },
    };
}

/** The number of points the trend request (time=30) was answered with in the capture — and the only length accepted. */
export const TREND_POINTS = 30;

/**
 * The trend of one getTrendByVersion answer (see the header). Exported for tests. The capture (30 points for time=30) had has_data true, the
 * points strictly increasing by one day each, the first on begin_date and the last on current_date; an answer that differs — has_data false, an
 * empty, short or long list, a repeated or out-of-order date, a list that does not run from begin_date to current_date — is a changed answer
 * and is refused, never shown as "a trend" (an empty list would read as "no trend").
 */
export function trendOf(json, what = '体验分趋势') {
    const data = objectField(json, 'data', what);
    if (flag(data, 'has_data', what) === false) throw mismatch(what, '"has_data" is false, an answer nobody has seen (nothing is guessed from it)');
    const list = rowsField(data, 'experience_score', what);
    const points = list.map((p, i) => {
        const w = `${what} point ${i}`;
        if (!isObject(p)) throw mismatch(w, 'the point is not an object');
        return { date: day(p.date, w, 'date'), score: score(p, 'score', w), shopScoreType: integer(p, 'shop_score_type', w) };
    });
    const isoDay = (v, key) => {
        if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw mismatch(what, `"${key}" is not a YYYY-MM-DD day`);
        return v;
    };
    const beginDate = isoDay(data.begin_date, 'begin_date');
    const currentDate = isoDay(data.current_date, 'current_date');
    if (points.length !== TREND_POINTS) throw mismatch(what, `${points.length} points for a ${TREND_POINTS}-day trend (the capture had ${TREND_POINTS})`);
    const step = (a, b) => Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`);
    for (let i = 1; i < points.length; i += 1) {
        if (step(points[i - 1].date, points[i].date) !== 86400e3) throw mismatch(what, `point ${i} (${points[i].date}) does not follow point ${i - 1} (${points[i - 1].date}) by one day`);
    }
    if (points[0].date !== beginDate) throw mismatch(what, '"begin_date" is not the day of the first point');
    if (points.at(-1).date !== currentDate) throw mismatch(what, '"current_date" is not the day of the last point');
    return {
        beginDate, currentDate, hasData: true,
        recent7AvgScore: score(data, 'recent_7_avg_score', what), recent14AvgScore: score(data, 'recent_14_avg_score', what),
        recent30AvgScore: score(data, 'recent_30_avg_score', what), points,
    };
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const t = await makeTransport(site, opts, ctx);
    try {
        const overviewJson = await readJson(t, site, buildRequest({ site, path: PATHS.overview, query: QUERIES.overview }), { what: '体验分概览' });
        const overview = overviewOf(overviewJson);
        const trendJson = await readJson(t, site, buildRequest({ site, path: PATHS.trend, query: QUERIES.trend }), { what: '体验分趋势' });
        const trend = trendOf(trendJson);
        return { result: { site: site.id, command: 'experience-score', ...(opts.raw ? { response: { overview: overviewJson, trend: trendJson } } : { overview, trend }) } };
    } finally {
        t.close();
    }
}
