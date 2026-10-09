// `compass experience-metrics`: the metrics behind the shop's 体验分 (experience score) — each sub-score, the fifteen metric nodes with their value, level, standing against peers, change
// against itself, the numerator / denominator the page shows for it and the metric's own history — 罗盘 体验 › 体验分 › 指标详情 (page /shop/ecology/experience-score; CP-12). Read only.
//
// Same request the page sends (captured 2026-09-28; the governance answers are not signed by the page, and the captured request carries none of the app's headers):
//   GET /governance/compass/getSubScoreMetricsV10?module_id=500229&page_id=20906&exp_version=v10
// module_id and page_id are the page's own identifiers; exp_version v10 is what the page asked for after its version-switch call answered v10 (`compass experience-score` says the
// same). Only these values have been seen sent, so no option is offered. No window: the answer carries its own (begin_date … current_date, 30 days).
//
// Answer contract (seen 2026-09-28): { st: 0, code: 0, msg: "", data, page: 0, size: 0, total: 0 } (the code the envelope reader takes is `code`). data: { shop_id, shop_name, category,
//   shop_order_latest_30_cnt, begin_date, current_date ("YYYYMMDD"), has_data true, score_type, done_info { update_time, done_date }, industry_brand_type, is_qic_shop,
//   formal_score_metric_info { dajian_shop_type, metrics: [15 × metric], shop_sub_score: [5 × { sub_score_node, sub_score_name, score, rise_than_yesterday, is_mask_detail, weight,
//   intervene_label_info (on three) }] } }. The shop's id, name and category text are NOT projected (`--raw` keeps them); nothing in the projection identifies the shop.
//   A metric: { node_id (a whole number), title, value { value_figure, value_type, decimal_places, metric_direction } } on all fifteen, and on some:
//     - nine "main" metrics (node ids 108 … 318): value_period [16 × { date "YYYYMMDD", value, industry_excellent_value }] — NEWEST FIRST, not consecutive days, the first on
//       current_date and the last on begin_date; the metric's value equalled the first point on all nine —, surpass_peers, compare_with_self, calculate_numerator [1 × { sub_title, value }],
//       calculate_denominator { sub_title, value }, diagnosis_display { is_display, is_diag_shop } and (on eight of them) level, a two-character text;
//     - six "bonus / penalty" nodes (501, 505, 506, 701, 702, 703): value, score, and on 701 / 702 / 703 an extra_info of detail counts that is not projected (`--raw` keeps it) — 701 and 703 also
//       carry calculate_numerator / calculate_denominator.
//   THE SENTINEL -9999: the front end names it EMPTY_SCORE (govern-ecology/static/js/async/282.fcfc2afc.js @106500: `i=-9999`, `isValidScore = finite && !== i`), and every score, value, change
//   and standing the page prints goes through it: -9999 prints as "-". So a -9999 anywhere here is "no value" and is read as null, never as a number — the capture had it in one metric's value,
//   31 period points, one surpass_peers and two compare_with_self (the same metric, whose numerator was 4 and denominator 0: no data for it).
//   Units (the same file, @107300): value_type is a code — 1 no suffix, 2 "%" (the value is a FRACTION, the page shows it × 100), 3 "小时", 4 "分" (score points, not money), 5 "条", 6 "秒", 7 "单", 8 "次",
//   9 "个", 10 "轮" — and 0 or any other code prints no suffix. decimal_places is how many digits the page prints; metric_direction 1 rounds the printed value UP (ceiling), 2 rounds it DOWN (floor),
//   any other value rounds half away from zero. The page's own display text was not compared. surpass_peers is a fraction the page shows × 100 as "%" (in the capture 0..1); compare_with_self is
//   a change in the metric's own unit (the page shows 上升 / 下降 / 持平 and the amount).
//   What the levels, the diagnosis flags, the score_type / industry_brand_type / dajian_shop_type codes and the calculate_* titles mean is the platform's; codes are passed on, titles are its own text.
//
// Not seen: has_data false, a metric without its value block, a bonus node with a numerator but no score, a value_type above 10, more than one numerator. HTTP form: not yet checked.

import { rowsField } from '../../read.mjs';
import { READ_HELP, READ_OPTIONS, isObject, mismatch, needBoolean, needInteger, needObject, needString, runRead, scoreValue } from './analysis-common.mjs';

export const PATH = '/governance/compass/getSubScoreMetricsV10';
export const QUERY = Object.freeze({ module_id: '500229', page_id: '20906', exp_version: 'v10' });
const WHAT = '体验分指标详情';
/** value_type → the page's own suffix and this project's name for it. 0 and any other code have no suffix and no name. */
export const VALUE_TYPES = Object.freeze({
    1: { unit: 'plain', label: '' }, 2: { unit: 'ratio', label: '%' }, 3: { unit: 'hour', label: '小时' }, 4: { unit: 'point', label: '分' }, 5: { unit: 'piece', label: '条' },
    6: { unit: 'second', label: '秒' }, 7: { unit: 'order', label: '单' }, 8: { unit: 'time', label: '次' }, 9: { unit: 'count', label: '个' }, 10: { unit: 'round', label: '轮' },
});

export const options = { ...READ_OPTIONS };

export const help = `dy compass experience-metrics — 罗盘 体验分 指标详情: the metrics behind the experience score (read only)

${READ_HELP}
No window and no selection: the request carries the page's own module and version fields only (module_id 500229, page_id 20906, exp_version v10) — the only values seen sent. One
request per run.
Result:
  hasData, beginDate, currentDate (the answer's own 30-day window), doneDate, updateTime (the platform's number), scoreType, industryBrandType, dajianShopType (codes; meanings not
  established), isQicShop, shopOrderLatest30Cnt (the platform's name and number),
  subScores: [{ node, name, score, riseThanYesterday, isMaskDetail, weight }] — the five sub-score nodes (weights as the platform gives them),
  metrics: [{ nodeId, title, value: { value, valueType, unit, unitLabel, decimalPlaces, metricDirection, rounding }, level, score, surpassPeers, compareWithSelf,
             numerator: [{ title, value }], denominator: { title, value }, period: [{ date, value, industryExcellent }] (newest first), diagnosis: { isDisplay, isDiagShop } }]
  A field a metric does not carry is null (level, score, standing, change, numerator, denominator, period, diagnosis are on some metrics only).
A value of -9999 is the platform's "no value" (the page prints "-"): it is null here, never a number. value.unit names the page's value_type code (ratio = a fraction shown x 100 with %,
point = score points, hour, piece, second, order, time, count, round, plain; other codes have no name), unitLabel is the page's own suffix, rounding is how the page rounds what it prints
(ceil / floor / half-up, from metric_direction 1 / 2 / other) — the number itself is the platform's, unrounded. Not compared with the page's display.
The shop's id, name and category text and the bonus nodes' extra_info stay in --raw; an answer with has_data false, a missing block or a malformed metric is SCHEMA_MISMATCH.
Not verified: the page's display, the meaning of the codes, has_data false, the HTTP form.
`;

const needScore = (obj, key, what) => scoreValue(obj?.[key], what, key);
const maybeScore = (obj, key, what) => (obj?.[key] === undefined || obj[key] === null ? null : scoreValue(obj[key], what, key));

const day = (v, what, key) => {
    if (typeof v !== 'string' || !/^\d{8}$/.test(v)) throw mismatch(what, `"${key}" is not a YYYYMMDD day`);
    return `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`;
};
const roundingOf = (direction) => (direction === 1 ? 'ceil' : direction === 2 ? 'floor' : 'half-up');

/** A { value_figure, value_type, decimal_places, metric_direction? } block: metric_direction is required on a metric's own value, absent on numerators and denominators. */
function valueBlock(v, what, { direction }) {
    if (!isObject(v)) throw mismatch(what, 'the value block is not an object');
    const type = needInteger(v, 'value_type', what);
    const known = Object.hasOwn(VALUE_TYPES, type) ? VALUE_TYPES[type] : null;
    const places = needInteger(v, 'decimal_places', what);
    if (places < 0) throw mismatch(what, '"decimal_places" is negative');
    const out = {
        value: needScore(v, 'value_figure', what), valueType: type, unit: known === null ? null : known.unit, unitLabel: known === null ? '' : known.label, decimalPlaces: places,
    };
    if (direction) {
        const d = needInteger(v, 'metric_direction', what);
        return { ...out, metricDirection: d, rounding: roundingOf(d) };
    }
    return out;
}

/** One metric node, checked against the contract above. */
function metricOf(m, i) {
    const w = `${WHAT} metric ${i}`;
    if (!isObject(m)) throw mismatch(WHAT, `metric ${i} is not an object`);
    const level = m.level === undefined || m.level === null ? null : needString(m, 'level', w);
    const period = m.value_period === undefined || m.value_period === null ? null : rowsField(m, 'value_period', w).map((p, j) => {
        const pw = `${w} value_period[${j}]`;
        if (!isObject(p)) throw mismatch(w, `value_period[${j}] is not an object`);
        return { date: day(p.date, pw, 'date'), value: needScore(p, 'value', pw), industryExcellent: needScore(p, 'industry_excellent_value', pw) };
    });
    if (period !== null && new Set(period.map((p) => p.date)).size !== period.length) throw mismatch(w, '"value_period" lists a day twice');
    const numerator = m.calculate_numerator === undefined || m.calculate_numerator === null ? null : rowsField(m, 'calculate_numerator', w).map((n, j) => {
        const nw = `${w} calculate_numerator[${j}]`;
        if (!isObject(n)) throw mismatch(w, `calculate_numerator[${j}] is not an object`);
        return { title: needString(n, 'sub_title', nw), value: valueBlock(n.value, `${nw} value`, { direction: false }) };
    });
    let denominator = null;
    if (m.calculate_denominator !== undefined && m.calculate_denominator !== null) {
        const d = needObject(m, 'calculate_denominator', w);
        denominator = { title: needString(d, 'sub_title', `${w} calculate_denominator`), value: valueBlock(d.value, `${w} calculate_denominator value`, { direction: false }) };
    }
    let diagnosis = null;
    if (m.diagnosis_display !== undefined && m.diagnosis_display !== null) {
        const g = needObject(m, 'diagnosis_display', w);
        diagnosis = { isDisplay: needBoolean(g, 'is_display', `${w} diagnosis_display`), isDiagShop: needBoolean(g, 'is_diag_shop', `${w} diagnosis_display`) };
    }
    return {
        nodeId: needInteger(m, 'node_id', w), title: needString(m, 'title', w), value: valueBlock(m.value, `${w} value`, { direction: true }), level,
        score: maybeScore(m, 'score', w), surpassPeers: maybeScore(m, 'surpass_peers', w), compareWithSelf: maybeScore(m, 'compare_with_self', w),
        numerator, denominator, period, diagnosis,
    };
}

/** The sub-scores and metrics of one answer, checked against the contract above. Exported for tests. */
export function subScoreMetrics(json, what = WHAT) {
    const data = needObject(json, 'data', what);
    if (needBoolean(data, 'has_data', what) === false) throw mismatch(what, '"has_data" is false, an answer nobody has seen (nothing is guessed from it)');
    const done = needObject(data, 'done_info', what);
    const info = needObject(data, 'formal_score_metric_info', what);
    const metrics = rowsField(info, 'metrics', what).map(metricOf);
    if (new Set(metrics.map((m) => m.nodeId)).size !== metrics.length) throw mismatch(what, '"metrics" lists a node twice');
    const subScores = rowsField(info, 'shop_sub_score', what).map((s, i) => {
        const w = `${what} shop_sub_score[${i}]`;
        if (!isObject(s)) throw mismatch(what, `shop_sub_score[${i}] is not an object`);
        return {
            node: needInteger(s, 'sub_score_node', w), name: needString(s, 'sub_score_name', w), score: needScore(s, 'score', w), riseThanYesterday: needScore(s, 'rise_than_yesterday', w),
            isMaskDetail: needBoolean(s, 'is_mask_detail', w), weight: needScore(s, 'weight', w),
        };
    });
    if (new Set(subScores.map((s) => s.node)).size !== subScores.length) throw mismatch(what, '"shop_sub_score" lists a node twice');
    return {
        hasData: true, beginDate: day(data.begin_date, what, 'begin_date'), currentDate: day(data.current_date, what, 'current_date'), doneDate: day(done.done_date, `${what} done_info`, 'done_date'),
        updateTime: needInteger(done, 'update_time', `${what} done_info`), scoreType: needInteger(data, 'score_type', what), industryBrandType: needInteger(data, 'industry_brand_type', what),
        dajianShopType: needInteger(info, 'dajian_shop_type', `${what} formal_score_metric_info`), isQicShop: needBoolean(data, 'is_qic_shop', what),
        shopOrderLatest30Cnt: needInteger(data, 'shop_order_latest_30_cnt', what), subScores, metrics,
    };
}

export function run(opts, ctx) {
    return runRead(opts, ctx, { command: 'experience-metrics', label: WHAT, path: PATH, window: null, query: () => ({ ...QUERY }), read: (json) => subScoreMetrics(json, WHAT) });
}
