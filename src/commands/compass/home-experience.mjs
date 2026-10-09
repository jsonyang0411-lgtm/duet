// `compass home-experience`: the merchant experience score as the 罗盘 home page shows it — the 首页 体验分 widget (CP-01; the full experience pages are CP-12's
// experience-* commands): the score and its change, the stage it is in, points deducted, the 商品 / 服务 / 物流 sub-scores, the bad-review / complaint / return rates and a short
// trend. Read only.
//
// The request (grade A for the method, path, query key, headers and the answer's shape — the home page capture of 2026-09-28 has it once — and B for the value): GET
// /compass_api/shop/common/homepage/core/prof_exp_score?grow_score_usable=true with the headers x-e2e-platform: compass and Agw-Js-Conv: str (both on the captured request). The page's
// code calls it `(0,eK.gq8)({grow_score_usable:!0})` (compass/shop_home/static/js/async/shop_home.cb4bfbe2.js @188220; gq8 is prof_exp_score in
// compass/shop_home/static/js/7040.0167ca56.js, through the wrapper that adds x-e2e-platform).
//
// Answer contract (one capture): { st: 0, msg, data: [ { cell_info: {…} } ], meta: [ { index_name, index_display, index_tip, hide, attribute?: { index_uuid }, children?: […] } × 7 ],
// extra: { score_type } }. The page pairs each meta entry with the cell of the same name, in the order meta gives (@188220): cell_info.<name>.<name>_index_values (cell_type 2, a
// metric: index_values { value, last_period_change, out_period_ratio, extra_value? }) or .<name>_chart (a chart) or .<name>_children (cell_type 4, rows). The capture's cells:
// exp_score, deducted_score, bad_comment_rate, complaint_rate, return_rate (metrics; each also carries a twin <name>_index_value that the page does not read), exp_score_detail
// (rows: cell_info.children_exp { name { value_str: product_exp | service_exp | logistics_exp }, exp_value, exp_type, exp_out_period_ratio } — the page shows them as 商品 / 服务 / 物流
// with their score) and exp_score_trend (a chart of exp_score, 8 points). extra.score_type is the stage: the page's texts are formal = 正式阶段 (满分100分, shown to consumers),
// growth = 成长阶段 (not shown to consumers), no_score = no score yet (近30天有效订单>30单 to get one). On exp_score, a last_period_change of -9999 is the page's "-" (no change to show)
// and positive is 上升 (较昨日, in points); deducted_score is shown as 「有差行为扣 N 分」 when above 0. A cell with unit 6 (the platform's "no value") is null, never a number;
// a sub-score's name is text read whatever its unit, as the page reads it (@195386), and a chart point without y is null, never 0.
//
// Not seen: a stage other than the capture's, an extra_value on a metric (the page reads <name>_type / <name>_diagnose there as a tag and a diagnosis), a meta entry without a
// cell. HTTP form: not yet checked (three other home page reads were refused over HTTP on 2026-09-29).

import { APP_HEADERS, UNITS } from './common.mjs';
import { READ_HELP, READ_OPTIONS, isObject, mismatch, needObject, needString, runRead } from './analysis-common.mjs';
import { nameOf } from './market-common.mjs';
import { rowsField } from '../../read.mjs';

export const PATH = '/compass_api/shop/common/homepage/core/prof_exp_score';
const WHAT = '罗盘首页体验分';
/** The sub-score codes with the page's labels and indicator uuids (shop_home.cb4bfbe2.js @188220, e1). */
export const SUB_SCORES = Object.freeze({ product_exp: '商品', service_exp: '服务', logistics_exp: '物流' });
/** The page's "no value" for the score's change (shop_home.cb4bfbe2.js: `-9999===c` → "-"). */
export const NO_CHANGE = -9999;

export const options = { ...READ_OPTIONS };

export const help = `dy compass home-experience — 罗盘 首页 体验分: the merchant experience score, its stage, sub-scores and rates as the home page shows them (read only)

${READ_HELP}
One request, the home page's own: GET ${PATH}?grow_score_usable=true. The request carries no date.
Result: stage (the platform's score_type: formal = 正式阶段, growth = 成长阶段, no_score = no score yet — the page's own texts), indicators (one entry per item the platform lists,
in its order: indicator, label, definition = the platform's hover text, hidden = its hide flag, kind = metric | rows | chart and, by kind: a metric's value, unit, unitCode,
change (last_period_change; on exp_score -9999 is the page's "-" and is null here; positive is 上升), changeRatio, tag and diagnosis (only when the platform sends them); rows —
the sub-scores — as { code (the name's text whatever its unit, as the page reads it; the page shows no row whose code is empty), label (商品 / 服务 / 物流), value, type,
changeRatio }; a chart's points as { label, value } — a point without a value is null, never 0), and a summary: score, scoreChange, deductedScore
(the page shows 「有差行为扣 N 分」 when above 0), subScores. A value with unit 6 (no value) is null, never a number; a missing item, cell or field the capture had is
SCHEMA_MISMATCH (exit 1). A cell the platform sends but does not list is named in unlisted.
Not verified: the page's display, other stages, the tag / diagnosis fields, the HTTP form (three other home page reads were refused over HTTP).
`;

/** A { unit, value } cell as { value, unit, unitCode }: unit 6 or no value is null; a value must be a finite number. */
function cellOf(x, what, { optional = false } = {}) {
    if (x === undefined || x === null) {
        if (optional) return { value: null, unit: null, unitCode: null };
        throw mismatch(what, 'the value cell is missing');
    }
    if (!isObject(x)) throw mismatch(what, 'a value cell is not an object');
    if (typeof x.unit !== 'number' || !Number.isFinite(x.unit)) throw mismatch(what, 'a value cell has no numeric unit');
    if (x.unit === 1) {
        if (x.value_str !== undefined && typeof x.value_str !== 'string') throw mismatch(what, 'a text cell has a value_str that is not text');
        return { value: typeof x.value_str === 'string' && x.value_str !== '' ? x.value_str : null, unit: 'text', unitCode: 1 };
    }
    if (x.value !== undefined && x.value !== null && (typeof x.value !== 'number' || !Number.isFinite(x.value))) throw mismatch(what, 'a numeric cell has a value that is not a number');
    return { value: x.unit === 6 || typeof x.value !== 'number' ? null : x.value, unit: nameOf(UNITS, x.unit), unitCode: x.unit };
}

/** A metric cell (<name>_index_values, cell_type 2). */
function metricOf(name, node, w) {
    const iv = needObject(node, 'index_values', w);
    const v = cellOf(iv.value, `${w} value`);
    if (v.unit === 'text') throw mismatch(w, 'a metric value is text');
    const change = cellOf(iv.last_period_change, `${w} last_period_change`, { optional: true }).value;
    const extra = iv.extra_value === undefined || iv.extra_value === null ? null : needObject(iv, 'extra_value', w);
    const flag = (key) => (extra && extra[key] !== undefined ? cellOf(extra[key], `${w} extra_value.${key}`).value : null);
    return {
        kind: 'metric', value: v.value, unit: v.unit, unitCode: v.unitCode,
        change: name === 'exp_score' && change === NO_CHANGE ? null : change,
        changeRatio: cellOf(iv.out_period_ratio, `${w} out_period_ratio`, { optional: true }).value,
        tag: flag(`${name}_type`), diagnosis: flag(`${name}_diagnose`),
    };
}

/**
 * The code of a sub-score row: its name cell's value_str, read WHATEVER the cell's unit — the page reads children_exp.name.value.value_str without looking at the unit
 * (shop_home.cb4bfbe2.js @195386) — the empty text as null (the page shows no row for it). Every captured name carried a value_str: a name without one is a changed answer.
 */
function subScoreCode(exp, w) {
    const x = needObject(needObject(exp, 'name', `${w} children_exp`), 'value', `${w} children_exp.name`);
    if (typeof x.unit !== 'number' || !Number.isFinite(x.unit)) throw mismatch(w, 'the row\'s name cell has no numeric unit');
    if (typeof x.value_str !== 'string') throw mismatch(w, 'the row\'s name has no value_str (every captured row had one)');
    return x.value_str === '' ? null : x.value_str;
}

/** A sub-score row (exp_score_detail's children): its children_exp cells. */
function subScoreOf(row, w) {
    if (!isObject(row)) throw mismatch(w, 'a row is not an object');
    const exp = needObject(needObject(row, 'cell_info', w), 'children_exp', w);
    const cell = (key) => cellOf(needObject(exp, key, `${w} children_exp`).value, `${w} children_exp.${key}`);
    const code = subScoreCode(exp, w);
    const value = cell('exp_value');
    return {
        code, label: code !== null && Object.hasOwn(SUB_SCORES, code) ? SUB_SCORES[code] : null,
        value: value.value, unit: value.unit, unitCode: value.unitCode, type: cell('exp_type').value, changeRatio: cell('exp_out_period_ratio').value,
    };
}

/** A chart cell (<name>_chart): the points of its series, in order. */
function chartPoints(name, node, w) {
    const chart = needObject(node, 'chart', w);
    const axis = needObject(chart, 'axis_data', w);
    const series = Object.entries(axis);
    if (series.length === 0) throw mismatch(w, 'the chart has no series');
    return {
        kind: 'chart',
        series: series.map(([s, list]) => {
            if (!Array.isArray(list)) throw mismatch(w, `series ${s} is not a list`);
            return {
                name: s,
                unitCode: isObject(chart.unit_type) && typeof chart.unit_type[s] === 'number' ? chart.unit_type[s] : null,
                points: list.map((p, i) => {
                    if (!isObject(p) || typeof p.x_str !== 'string') throw mismatch(w, `series ${s} point ${i} has no x_str`);
                    if (p.y !== undefined && p.y !== null && (typeof p.y !== 'number' || !Number.isFinite(p.y))) throw mismatch(w, `series ${s} point ${i} has a y that is not a number`);
                    return { label: p.x_str, value: typeof p.y === 'number' ? p.y : null };
                }),
            };
        }),
    };
}

/** The widget of one prof_exp_score answer, checked against the contract above. Exported for tests. */
export function homeExperienceOf(json, what = WHAT) {
    const rows = rowsField(json, 'data', what);
    if (rows.length !== 1 || !isObject(rows[0]) || !isObject(rows[0].cell_info)) throw mismatch(what, '"data" is not the one row with a cell_info the capture had');
    const info = rows[0].cell_info;
    const meta = rowsField(json, 'meta', what);
    const extra = needObject(json, 'extra', what);
    const stage = needString(extra, 'score_type', `${what} extra`);
    const listed = new Set();
    const indicators = meta.map((m, i) => {
        if (!isObject(m)) throw mismatch(what, `meta[${i}] is not an object`);
        const name = needString(m, 'index_name', `${what} meta[${i}]`);
        if (name === null) throw mismatch(what, `meta[${i}] names no indicator`);
        if (listed.has(name)) throw mismatch(what, `meta lists ${name} twice`);
        listed.add(name);
        if (typeof m.hide !== 'boolean') throw mismatch(what, `meta[${i}] "hide" is not a boolean`);
        const w = `${what} ${name}`;
        const holder = info[name];
        if (!isObject(holder)) throw mismatch(w, 'the listed item has no cell');
        const head = {
            indicator: name, label: needString(m, 'index_display', `${what} meta[${i}]`), definition: needString(m, 'index_tip', `${what} meta[${i}]`), hidden: m.hide,
        };
        // the page's own order: <name>_index_values, else <name>_chart, else <name>_children
        if (holder[`${name}_index_values`] !== undefined) return { ...head, ...metricOf(name, needObject(holder, `${name}_index_values`, w), w) };
        if (holder[`${name}_chart`] !== undefined) return { ...head, ...chartPoints(name, needObject(holder, `${name}_chart`, w), w) };
        if (holder[`${name}_children`] !== undefined) {
            const node = needObject(holder, `${name}_children`, w);
            if (!Array.isArray(node.children)) throw mismatch(w, '"children" is not a list');
            return { ...head, kind: 'rows', rows: node.children.map((r, j) => subScoreOf(r, `${w} row ${j}`)) };
        }
        throw mismatch(w, 'the listed item\'s cell is neither a metric, a chart nor rows');
    });
    const by = (n) => indicators.find((x) => x.indicator === n);
    const score = by('exp_score');
    const deducted = by('deducted_score');
    const detail = by('exp_score_detail');
    if (!score || score.kind !== 'metric') throw mismatch(what, 'the listed items have no exp_score metric');
    return {
        stage,
        score: score.value, scoreChange: score.change,
        deductedScore: deducted && deducted.kind === 'metric' ? deducted.value : null,
        subScores: detail && detail.kind === 'rows' ? detail.rows : [],
        indicators,
        unlisted: Object.keys(info).filter((k) => !listed.has(k)),
    };
}

export async function run(opts, ctx) {
    return runRead(opts, ctx, {
        command: 'home-experience', label: WHAT, path: PATH, window: null, headers: APP_HEADERS,
        query: () => ({ grow_score_usable: 'true' }),
        read: (json) => homeExperienceOf(json),
    });
}
