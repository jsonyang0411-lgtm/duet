// Shared readers of the 罗盘 物流 (logistics timeliness) answers: the request headers and window body the page sends, the figure / metric cells, and the
// four answers' checked projections (overview, trend, breakdown rows, timeout counts). CP-12 (体验: 售后、评价、客服、物流、体验分与诊断).
//
// Where they come from (captured 2026-09-28, page 罗盘 › 物流 on compass.jinritemai.com; the gateway is /shopuser/support/…, which is NOT the compass_api gateway: its
// answers are { errno, st, msg, code, data, page, total, size } — `code` 0 is the business success, and `page` / `total` / `size` beside `data` are small counts of
// no known meaning that no command here reads). The three timeliness endpoints are POST READS (they change nothing: they take the window and the paging in a JSON body
// and answer figures); the captured requests carry Content-Type application/json (no charset) and `Agw-Js-Conv: str`, and NOT `x-e2e-platform` (the page's app layer for
// this gateway is another one), so a command sends exactly those two headers (LOGISTICS_POST_HEADERS). The anti-forgery header of a POST is the page's / the transport's.
//
// Window: every captured request carries dateType "7d" and endDate = yesterday as YYYYMMDD (Beijing time; the 7 points of the trend ended on it), judgeMode true and
// industryCompareLevel "base". No other value has been seen, so no window, level or judge-mode option is offered (windowBody). This page has NO date picker: the captured page asked no date
// configuration (logistics.json: no data_range_v2; none in the logistics app's code) and sends yesterday by the browser's clock, so the window stays the clock's here - and the platform
// may answer other days than the ones asked for: at 02:38 on 2026-10-10 the trend's first point was a day before the first day asked for, and at 03:48 on 2026-10-10 the trend, asked for
// 2026-10-03 … 2026-10-09, answered the seven days 2026-10-02 … 2026-10-08 (the main window's live findings, kept outside the repository; see trendOf). The page labels its chart with the points'
// own dates (async/5838.203845d4.js @40000), and so does the trend command: it reports the days it was answered. The overview and the breakdown answers name no day: their window is the days
// asked for (logistics-overview.mjs).
//
// Figures: every number the answers carry sits in a { value, unit } pair whose unit is a WORD the platform names — "percentage", "hour", "cnt" are the three seen; another
// word is kept as it is. `m2m` is the platform's own name for the change of a figure against the previous period (unit "percentage" on every captured one; how it is
// computed was not verified), `peerAverage` the same figure for the peers (same unit as the figure, with its own m2m), `ratio` a share (unit "percentage"), `denominator`
// the count a rate was taken over. Absent sub-figures are null; a present one must be well-formed. A number is never coerced from text.
//
// Not seen: a window other than 7d, judgeMode false, another compare level, a page after the first of a breakdown, an empty breakdown, a figure that is null.

import { objectField, rowsField, totalField } from '../../read.mjs';
import { epochSeconds, isObject, mismatch, needBoolean, needId, needInteger, needNumber, needObject } from './analysis-common.mjs';

/** The headers the captured POST reads carry (and no others of the app's): the JSON content type exactly as captured, and the id-as-text switch. */
export const LOGISTICS_POST_HEADERS = Object.freeze([['Content-Type', 'application/json'], ['Agw-Js-Conv', 'str']]);
/** The one header the captured GET read (getTimeoutOrderCount) carries. */
export const LOGISTICS_GET_HEADERS = Object.freeze([['Agw-Js-Conv', 'str']]);

export const DATE_TYPE = '7d';
export const DATE_TYPE_NAME = '近7天';

/** The window fields of the page's POST body, in the captured key order: dateType, endDate (yesterday, YYYYMMDD), judgeMode, industryCompareLevel. */
export function windowBody(w) {
    return { dateType: DATE_TYPE, endDate: w.end.replace(/-/g, ''), judgeMode: true, industryCompareLevel: 'base' };
}

/** The result's `window` for these commands (the page's own "7d", not the compass_api date_type 21). */
export function windowOut(w) {
    return { dateType: DATE_TYPE, dateTypeName: DATE_TYPE_NAME, begin: w.begin, end: w.end };
}

const UNIT_WHAT = 'a unit';
/** A required non-empty text (the unit word). */
function needWord(obj, key, what) {
    const v = obj?.[key];
    if (typeof v !== 'string' || v === '') throw mismatch(what, `"${key}" is ${v === undefined ? 'missing' : typeof v === 'string' ? 'empty' : 'not a string'} (${UNIT_WHAT} word)`);
    return v;
}

/** A { value, unit } pair as { value, unit }: a finite number and the platform's unit word, both required. */
export function figureOf(x, what, label) {
    if (!isObject(x)) throw mismatch(what, `${label} is ${x === undefined ? 'missing' : 'not an object'}`);
    const w = `${what} ${label}`;
    return { value: needNumber(x, 'value', w), unit: needWord(x, 'unit', w) };
}

/** A figure that may be absent (absent or null → null); a present one must be well-formed. */
const optionalFigure = (x, what, label) => (x === undefined || x === null ? null : figureOf(x, what, label));

/**
 * One metric of a timeliness answer: { value, unit, m2m, peer, ratio, denominator } — value / unit required; m2m, ratio and denominator null when absent; `peer`
 * (peerAverage: { value, unit, m2m }) required when `peer: 'required'` (every metric of the overview carried it), otherwise null when absent. A peer figure must be in
 * the metric's own unit (every captured one was).
 */
export function metricOf(x, what, key, { peer = 'optional' } = {}) {
    if (!isObject(x)) throw mismatch(what, `"${key}" is ${x === undefined ? 'missing' : 'not an object'}`);
    const w = `${what} ${key}`;
    const own = figureOf(x, w, 'figure');
    let peerAverage = null;
    if (x.peerAverage === undefined || x.peerAverage === null) {
        if (peer === 'required') throw mismatch(w, '"peerAverage" is missing (every captured overview metric carried it)');
    } else {
        const p = figureOf(x.peerAverage, w, 'peerAverage');
        if (p.unit !== own.unit) throw mismatch(w, `peerAverage is in unit "${p.unit.slice(0, 20)}", the figure in "${own.unit.slice(0, 20)}"`);
        peerAverage = { ...p, m2m: optionalFigure(x.peerAverage.m2m, w, 'peerAverage.m2m') };
    }
    let denominator = null;
    if (x.denominator !== undefined && x.denominator !== null) {
        denominator = needInteger(x, 'denominator', w);
        if (denominator < 0) throw mismatch(w, '"denominator" is negative');
    }
    return { ...own, m2m: optionalFigure(x.m2m, w, 'm2m'), peer: peerAverage, ratio: optionalFigure(x.ratio, w, 'ratio'), denominator };
}

/** A 10-digit epoch-seconds field as { at (Beijing time text), timestamp }; a missing / non-whole / negative / zero value is a changed answer. */
export function updateTime(v, what, label) {
    const at = epochSeconds(v, what, label);
    if (at === null) throw mismatch(what, `${label} is 0`);
    return { at, timestamp: v };
}

// ---- the overview ------------------------------------------------------------------------------------------------------------------

/** The stages and metrics of getTimelinessOverview (all present in the capture, in this order; each metric carries a peerAverage). */
export const OVERVIEW_STAGES = Object.freeze({
    shipStage: ['rate', 'duration', 'timeoutCnt', 'stockoutRate', 'stockoutOrderCnt'],
    collectStage: ['rate', 'duration', 'timeoutCnt'],
    arriveStage: ['rate', 'duration', 'transTimeoutCnt', 'dispatchTimeoutCnt', 'signTimeoutCnt'],
});

/**
 * getTimelinessOverview's answer: data = { shipStage, collectStage, arriveStage (each an object of metrics), dataUpdateTime }. Every captured stage and metric is required;
 * one more stage or metric of the same shape is read like the others (a new shape is SCHEMA_MISMATCH). Returns { updatedAt, updatedTimestamp, stages: [{ stage, metrics:
 * [{ key, value, unit, m2m, peer, ratio, denominator }] }] } in the platform's order.
 */
export function overviewOf(json, what) {
    const data = objectField(json, 'data', what);
    const upd = updateTime(data.dataUpdateTime, what, '"dataUpdateTime"');
    for (const stage of Object.keys(OVERVIEW_STAGES)) if (!isObject(data[stage])) throw mismatch(what, `"${stage}" is ${data[stage] === undefined ? 'missing' : 'not an object'}`);
    const stages = Object.entries(data).filter(([k]) => k !== 'dataUpdateTime').map(([stage, sv]) => {
        if (!isObject(sv)) throw mismatch(what, `"${stage}" is not an object`);
        for (const m of Object.hasOwn(OVERVIEW_STAGES, stage) ? OVERVIEW_STAGES[stage] : []) if (sv[m] === undefined) throw mismatch(what, `"${stage}.${m}" is missing`);
        const keys = Object.keys(sv);
        if (keys.length === 0) throw mismatch(what, `"${stage}" carries no metric`);
        return { stage, metrics: keys.map((key) => ({ key, ...metricOf(sv[key], `${what} ${stage}`, key, { peer: 'required' }) })) };
    });
    return { updatedAt: upd.at, updatedTimestamp: upd.timestamp, stages };
}

// ---- the trend ---------------------------------------------------------------------------------------------------------------------

/** The stages and metric keys of getTimelinessTrend (all present in the capture; a stage's `metrics` is a list). */
export const TREND_STAGES = Object.freeze({
    shipStage: ['shipRate', 'payToShipDuration', 'shipTimeoutOrderCount', 'stockoutRate', 'stockoutOrderCount'],
    collectStage: ['collectRate', 'shipToCollectDuration', 'collectTimeoutOrderCount'],
    arriveStage: ['signRate', 'collectToSignDuration', 'shipTransTimeoutOrderCount', 'transTimeoutOrderCount', 'dispatchTimeoutOrderCount'],
});

/** A calendar day written YYYY-MM-DD (the one form the answers carried) as a number of days since the epoch, or null for anything else - 2026-02-30 is not a day, nor is 2026/09/22. */
function dayNumber(v) {
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
    const t = Date.parse(`${v}T00:00:00Z`);
    return Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== v ? null : t / 86400e3;
}

/** One point { date, value, momRatio?, promotionLabel? }: date (a calendar day, YYYY-MM-DD) and value required, the two others null when absent. Which day it must be is the series' business (trendOf). */
function pointOf(p, what) {
    if (!isObject(p)) throw mismatch(what, 'a point is not an object');
    if (dayNumber(p.date) === null) throw mismatch(what, `a point is dated ${JSON.stringify(String(p.date).slice(0, 12))}, which is not a YYYY-MM-DD calendar day`);
    const out = { date: p.date, value: needNumber(p, 'value', what), momRatio: null, promotionLabel: null };
    if (p.momRatio !== undefined && p.momRatio !== null) out.momRatio = needNumber(p, 'momRatio', what);
    if (p.promotionLabel !== undefined && p.promotionLabel !== null) {
        if (typeof p.promotionLabel !== 'string') throw mismatch(what, '"promotionLabel" is not a string');
        out.promotionLabel = p.promotionLabel === '' ? null : p.promotionLabel;
    }
    return out;
}

/**
 * getTimelinessTrend's answer: data = { shipStage, collectStage, arriveStage: { metrics: [{ metricKey, metricName, unit, positiveTrendGood, series: [{ groupKey,
 * groupType, points: [{ date, value, momRatio?, promotionLabel? }] }] }] }, dataUpdateTime }. `days` are the days of the window ASKED FOR (YYYY-MM-DD, begin to end): every series
 * has exactly that many points (7 in the capture), and they are the days the platform ANSWERED - the days asked for when the platform has data up to the day asked for, and
 * at 02:38 on 2026-10-10 an earlier series (its first point was a day before the first day asked for; the gateway did not refuse the date; the page draws its chart from the points'
 * own dates, so this does too). What is accepted: seven consecutive calendar days (YYYY-MM-DD, ascending), the same in every series of every metric of every stage, the last of them no later than the last
 * day asked for; anything else is SCHEMA_MISMATCH. Each metric carries a "shop" and an "industry" series once. Every captured metric is required; another metric of the same shape is read
 * like the others. Returns { updatedAt, updatedTimestamp, stages, answerWindow: { begin, end, sameAsWindow } } - answerWindow is the days the series cover, sameAsWindow whether they are
 * exactly `days`.
 */
export function trendOf(json, what, days) {
    const data = objectField(json, 'data', what);
    const upd = updateTime(data.dataUpdateTime, what, '"dataUpdateTime"');
    for (const stage of Object.keys(TREND_STAGES)) if (!isObject(data[stage])) throw mismatch(what, `"${stage}" is ${data[stage] === undefined ? 'missing' : 'not an object'}`);
    let answered = null; // the days the first series covers: every other series must cover the same ones
    const stages = Object.entries(data).filter(([k]) => k !== 'dataUpdateTime').map(([stage, sv]) => {
        if (!isObject(sv)) throw mismatch(what, `"${stage}" is not an object`);
        const list = rowsField(sv, 'metrics', `${what} ${stage}`);
        const metrics = list.map((m, i) => {
            const w = `${what} ${stage} metrics[${i}]`;
            if (!isObject(m)) throw mismatch(what, `${stage} metrics[${i}] is not an object`);
            const key = needWord(m, 'metricKey', w);
            const series = rowsField(m, 'series', `${w} (${key})`).map((s, j) => {
                const sw = `${w} (${key}) series[${j}]`;
                if (!isObject(s)) throw mismatch(what, `${key} series[${j}] is not an object`);
                const points = rowsField(s, 'points', sw);
                if (points.length !== days.length) throw mismatch(sw, `carries ${points.length} points for a window of ${days.length} days`);
                const shaped = points.map((p) => pointOf(p, sw));
                const dates = shaped.map((p) => p.date);
                dates.forEach((d, k) => {
                    if (k > 0 && dayNumber(d) !== dayNumber(dates[k - 1]) + 1) throw mismatch(sw, `the points are not ${days.length} consecutive days: ${dates[k - 1]} is followed by ${d}`);
                });
                if (answered === null) {
                    if (dates.at(-1) > days.at(-1)) throw mismatch(sw, `the series ends ${dates.at(-1)}, after the last day asked for (${days.at(-1)})`);
                    answered = dates;
                } else if (dates.some((d, k) => d !== answered[k])) {
                    throw mismatch(sw, `covers ${dates[0]} … ${dates.at(-1)} where the first series covers ${answered[0]} … ${answered.at(-1)}`);
                }
                return { group: needWord(s, 'groupKey', sw), groupType: needWord(s, 'groupType', sw), points: shaped };
            });
            const groups = series.map((s) => s.group);
            if (new Set(groups).size !== groups.length) throw mismatch(w, `"${key}" lists a series twice`);
            for (const g of ['shop', 'industry']) if (!groups.includes(g)) throw mismatch(w, `"${key}" has no "${g}" series`);
            return { key, name: needWord(m, 'metricName', w), unit: needWord(m, 'unit', w), positiveTrendGood: needBoolean(m, 'positiveTrendGood', w), series };
        });
        const keys = metrics.map((m) => m.key);
        if (new Set(keys).size !== keys.length) throw mismatch(what, `"${stage}" lists a metric twice`);
        for (const need of Object.hasOwn(TREND_STAGES, stage) ? TREND_STAGES[stage] : []) if (!keys.includes(need)) throw mismatch(what, `"${stage}" has no "${need}" metric`);
        if (metrics.length === 0) throw mismatch(what, `"${stage}" carries no metric`);
        return { stage, metrics };
    });
    if (answered === null) throw mismatch(what, 'the answer carries no series');
    return {
        updatedAt: upd.at, updatedTimestamp: upd.timestamp, stages,
        answerWindow: { begin: answered[0], end: answered.at(-1), sameAsWindow: answered.every((d, k) => d === days[k]) },
    };
}

// ---- the breakdown -----------------------------------------------------------------------------------------------------------------

/** The 21 metrics every row of getTimelinessDimList carried, in the platform's order (each: value, unit; m2m / peerAverage / ratio on some). */
export const BREAKDOWN_METRICS = Object.freeze([
    'shouldShipOrdCnt', 'shouldCollectTrackCnt', 'shouldArriveTrackCnt', 'shipIntimeRate', 'payShipDurAvg', 'shipTimeoutCnt', 'stockoutRate', 'stockoutOrderCnt',
    'collectIntimeRate', 'shipCollectDurAvg', 'collectTimeoutCnt', 'arriveIntimeRate', 'collectArriveDurAvg', 'payCollectDurAvg', 'collectShiptransDurAvg',
    'shiptransDelivDurAvg', 'delivArriveDurAvg', 'shiptransTimeoutCnt', 'transTimeoutCnt', 'signTimeoutCnt', 'lineStandardDay',
]);

/** A required text (the empty text is null). */
function needText(obj, key, what) {
    const v = obj?.[key];
    if (typeof v !== 'string') throw mismatch(what, `"${key}" is ${v === undefined ? 'missing' : 'not a string'}`);
    return v === '' ? null : v;
}

/** A required text of digits (a code such as a province, city or site code): kept as text, never a number. */
function needCode(obj, key, what) {
    const v = obj?.[key];
    if (typeof v !== 'string' || !/^\d{1,32}$/.test(v)) throw mismatch(what, `"${key}" is ${v === undefined ? 'missing' : 'not a text of digits'}`);
    return v;
}

function addressOf(x, what, label) {
    if (!isObject(x)) throw mismatch(what, `"${label}" is ${x === undefined ? 'missing' : 'not an object'}`);
    const w = `${what} ${label}`;
    return { provinceCode: needCode(x, 'provinceCode', w), province: needText(x, 'provinceName', w), cityCode: needCode(x, 'cityCode', w), city: needText(x, 'cityName', w) };
}

/** The three dimensions the page lists by, each with the stage and sort the page's tab sent (the only combinations seen) and the reader of a row's `dim`. */
export const DIMENSIONS = Object.freeze({
    product: {
        stage: 'ship', orderColumn: 'shipIntimeRate', name: '商品维度',
        dim: (d, what) => {
            const p = needObject(d, 'productInfo', what);
            return { productId: needId(p.productId, what, 'productId'), name: needText(p, 'productName', what), image: needText(p, 'productImg', what) };
        },
        key: (d) => d.productInfo?.productId,
    },
    site: {
        stage: 'collect', orderColumn: 'collectIntimeRate', name: '站点维度',
        dim: (d, what) => {
            const s = needObject(d, 'siteInfo', what);
            const e = needObject(s, 'express', `${what} siteInfo`);
            return {
                siteCode: needCode(s, 'siteCode', what), name: needText(s, 'siteName', what),
                express: { code: needText(e, 'express', `${what} express`), name: needText(e, 'expressName', `${what} express`), url: needText(e, 'expressUrl', `${what} express`) },
            };
        },
        key: (d) => (typeof d.siteInfo?.siteCode === 'string' ? `${d.siteInfo?.express?.express ?? ''}/${d.siteInfo.siteCode}` : undefined),
    },
    route: {
        stage: 'sign', orderColumn: 'lineArriveOntimeRate', name: '线路维度',
        dim: (d, what) => ({ from: addressOf(d.sendAddress, what, 'sendAddress'), to: addressOf(d.receiveAddress, what, 'receiveAddress') }),
        key: (d) => (typeof d.sendAddress?.cityCode === 'string' && typeof d.receiveAddress?.cityCode === 'string' ? `${d.sendAddress.cityCode}>${d.receiveAddress.cityCode}` : undefined),
    },
});

/**
 * One page of getTimelinessDimList: data = { dataList: [row], total, page, pageSize, dataUpdateTime }. `page` / `pageSize` are the request's: the answer must echo them
 * (a platform that answered another page is a changed answer). Every row is an object with a `dim` object and the 21 metrics; the total is a count, not below the rows
 * shown. Returns { list, total, updatedAt, updatedTimestamp } — the first page's update time is kept by the caller.
 */
export function breakdownPage(json, what, by, page, pageSize) {
    const data = objectField(json, 'data', what);
    const list = rowsField(data, 'dataList', what);
    const total = totalField(data, 'total', what);
    if (list.length > total) throw mismatch(what, `"total" is ${total} but the page shows ${list.length} rows`);
    if (data.page !== page) throw mismatch(what, `"page" is ${data.page === undefined ? 'missing' : JSON.stringify(data.page)}, not the requested ${page}`);
    if (data.pageSize !== pageSize) throw mismatch(what, `"pageSize" is ${data.pageSize === undefined ? 'missing' : JSON.stringify(data.pageSize)}, not the requested ${pageSize}`);
    const upd = updateTime(data.dataUpdateTime, what, '"dataUpdateTime"');
    list.forEach((row, i) => {
        if (!isObject(row) || !isObject(row.dim)) throw mismatch(what, `row ${i} of "dataList" has no dim object`);
        if (DIMENSIONS[by].key(row.dim) === undefined) throw mismatch(what, `row ${i} of "dataList" has no ${by} identity in its dim`);
    });
    return { list, total, updatedAt: upd.at, updatedTimestamp: upd.timestamp };
}

/** One row as documented: { dim (by the dimension), metrics: { <name>: { value, unit, m2m, peer, ratio, denominator } } }. */
export function breakdownRow(row, by, what) {
    const dim = DIMENSIONS[by].dim(row.dim, `${what} dim`);
    const metrics = {};
    for (const name of BREAKDOWN_METRICS) metrics[name] = metricOf(row[name], `${what} row`, name);
    return { dim, metrics };
}

// ---- the timeout counts -------------------------------------------------------------------------------------------------------------

/**
 * getTimeoutOrderCount's answer: data = { stageList: [{ stageKey, stageName, stageDesc, indicators: [{ indicatorName, desc, timeOutOrderCount, jumpUrl }] }], updateTime,
 * hasFulfillmentTimeoutOrder }. Counts are whole numbers of 0 or more; a stage key occurs once. Returns { updatedAt, updatedTimestamp, hasFulfillmentTimeoutOrder,
 * stages: [{ stage, name, description, indicators: [{ name, description, timeoutOrderCount, link }] }] }.
 */
export function timeoutOf(json, what) {
    const data = objectField(json, 'data', what);
    const upd = updateTime(data.updateTime, what, '"updateTime"');
    const list = rowsField(data, 'stageList', what);
    const stages = list.map((s, i) => {
        const w = `${what} stageList[${i}]`;
        if (!isObject(s)) throw mismatch(what, `stageList[${i}] is not an object`);
        const indicators = rowsField(s, 'indicators', w).map((x, j) => {
            const iw = `${w} indicators[${j}]`;
            if (!isObject(x)) throw mismatch(what, `${w} indicators[${j}] is not an object`);
            const count = needInteger(x, 'timeOutOrderCount', iw);
            if (count < 0) throw mismatch(iw, '"timeOutOrderCount" is negative');
            return { name: needText(x, 'indicatorName', iw), description: needText(x, 'desc', iw), timeoutOrderCount: count, link: needText(x, 'jumpUrl', iw) };
        });
        return { stage: needWord(s, 'stageKey', w), name: needText(s, 'stageName', w), description: needText(s, 'stageDesc', w), indicators };
    });
    const keys = stages.map((s) => s.stage);
    if (new Set(keys).size !== keys.length) throw mismatch(what, '"stageList" lists a stage twice');
    return { updatedAt: upd.at, updatedTimestamp: upd.timestamp, hasFulfillmentTimeoutOrder: needBoolean(data, 'hasFulfillmentTimeoutOrder', what), stages };
}
