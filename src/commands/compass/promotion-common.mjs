// Shared readers of the MARKETING DATA answers (营销数据) that 罗盘's 销售分析 page (/shop/sell-analysis, chunk shop_business_part; CP-11) asks the marketing service for: the summary and the
// daily trend of the shop's marketing tools, and the list of its coupons with each one's figures. Read only.
//
// The requests (captured 2026-09-28; GET /marketing/marketing_data/v1/query_promotion_data_compass | …_trend_compass | …_list_compass — NOT under /compass_api): the summary and the trend carry
//   date_type 2, date_range (a JSON TEXT: {"end_time_str":"YYYY/MM/DD 00:00:00","start_time_str":"YYYY/MM/DD 00:00:00","start_time":<epoch seconds>,"end_time":<epoch seconds>} in that key
//   order, both times at Beijing midnight; as captured, the 7 days ending the capture day's yesterday) and source_type; the list carries source_type 7, status 0, page, page_size 10, DownloadExcel false, coupon_type 1.
//   Headers: `X-Ecom-Platform-Source: helpdesk|compass` and `Agw-Js-Conv: str` on all five captured requests (the first is a constant the page's own code sets on the summary call).
//   The page's enums (compass/marketing/static/js/async/shop_business_part.70b3db70.js @635–@1282, public front-end code): date_type LAST_DAY 1, LAST_7_DAYS 2, LAST_30_DAYS 3,
//   ACTIVITY_DATS 4, CUSTOM 5 — only 2 was seen sent; source_type UnKnown 0, ALL 1, SingleReduction 2 (单品直降), ShopDeduction 3 (新人礼金), Gift 4 (赠品), MultiDiscount 5 (多件优惠),
//   MultiDeduction 6 (多单立减), Coupon 7 (优惠券), CommentGift 8 (评价有礼) — only 1 (the summary and trend) and 7 (all three) were seen sent; coupon status ALL 0, CREATED 1, ENABLED 2, EXPIRED 3,
//   DISABLED 4 and coupon_type ALL 0, GeneralCoupon 1, FansCoupon 2, RepurchaseCoupon 3, SurpriseCoupon 4, KolCoupon 5 — only status 0 and coupon_type 1 were seen sent. So no other value is offered.
//
// The answers: { code: 0, msg: "", data } — NO `st` (the envelope's code the reader takes is `code`); the list also carries total, page (0 on the answer to page 1) and size at the top level.
//   A figure { val, ratio, val_type }: val_type is the page's enum Number 1 | Price 2 | Ratio 3 | FLOAT 4 (the same file @635): the page prints 1 and 4 as a plain number, 2 through its shared
//   formatter as unit "price" — the same fen as unit 3 elsewhere in 罗盘 (the page shows 元 = val / 100) — and 3 as the platform's own text `ratio` ("12.34%"; in every captured case val
//   was the percentage x 100 rounded: 45 of 45), and ANY OTHER val_type as "-" (no value: 0 was seen with val 0 and an empty text on compare_data / rate_data). A metric of stats_data:
//   { val, field_name (the platform's label), ratio_trend (-1, 0 or 1; the page's code does not read it, so what -1 means is not established), compare_data (the page's 「较上周期」: the page shows
//   compare_data.val x 1e-4 as a signed trend), rate_data (the page's 「占比全店」), data_val_list ([] in every capture), industry_data (null, or { level 1..3, industry_name, data: figure }) }.
//   The summary and the list carry 14 metrics for source 1 and 22 for source 7; the trend the same names (METRIC_NAMES). Every one of those names is REQUIRED in each answer of its
//   source — a missing metric is SCHEMA_MISMATCH, not "no data" — and a name the captures never carried is read and passed on.
// The trend: data.<metric> = { data_trend: { "0": [points], "1", "2", "3" }, data_source_list: [], field_name } — a point { timestamp (epoch seconds, Beijing midnight), data: figure }; the four
//   keys are the page's series enum MARKET 0 (本店铺), TOP 1 (同行顶尖), BENCHMARK 2 (同行标杆), BASELINE 3 (同行基准) (@635, @66865); in the captures every series had the 7 window days. Series 0, 2 and 3 were
//   on every captured metric (REQUIRED_SERIES); series 1 was absent on market_pay_amount_per_user in both sources' captures, so it is the one that may be absent. data_source_list would
//   hold the composition by tool ({ source_type, data: figure }: the page's chart 「营销工具构成」) — [] in both captures, so its entries are read as the page's code reads them and never seen.
//   A series need not hold every day of the window. Read live on 2026-10-10 at 03:52 (the main window, read only, page transport; key names and days only), for the window 2026-10-02 … 2026-10-08: series 1, 2 and 3
//   held the seven days and series 0 (the shop's own) held SIX, 2026-10-02 … 2026-10-07, for every indicator looked at (coupon_apply_cnt, coupon_use_cnt, market_discount_amt, market_exposure_conversion_rate),
//   each point carrying its own timestamp. So a point is dated by ITS timestamp, never by its position, and a series is accepted when its days are consecutive days of the window (trendMetricOf); a day
//   outside the window, a gap, a repeated day, a day out of order and a time that is not Beijing midnight are still a changed answer. A series that holds fewer days than the window is reported (shortSeriesOf,
//   shortSeriesNote); a series with no point at all is empty, as it always was accepted.
//
// Not seen: another date_type, source_type, status or coupon_type, a non-empty data_val_list or data_source_list, a metric without industry_data on a summary, a val_type above 4 with a value. HTTP form:
// not yet checked.

import { rowsField } from '../../read.mjs';
import { isObject, mismatch, needInteger, needNumber, needObject, needString } from './analysis-common.mjs';

/** The headers the page's requests to these endpoints carry (the first is the page's own constant). */
export const DATA_HEADERS = Object.freeze([['X-Ecom-Platform-Source', 'helpdesk|compass'], ['Agw-Js-Conv', 'str']]);
/** The source_type values seen sent (the page's enum: ALL 1, Coupon 7). */
export const SOURCES = Object.freeze({ all: 1, coupon: 7 });
/** The marketing date_type of the last 7 days (LAST_7_DAYS). */
export const DATE_TYPE = '2';
/** The window the result reports for these endpoints: the marketing service's own date_type, not 罗盘's. */
export const windowOut = (w) => ({ dateType: DATE_TYPE, dateTypeName: '近7天', begin: w.begin, end: w.end });

/** val_type → this project's unit name (Number 1 count, Price 2 fen, Ratio 3 rate, FLOAT 4 number). */
export const FIGURE_TYPES = Object.freeze({ 1: 'count', 2: 'fen', 3: 'rate', 4: 'number' });
/** The page's series enum for the trend's keys. */
export const SERIES_NAMES = Object.freeze({ 0: '本店铺', 1: '同行顶尖', 2: '同行标杆', 3: '同行基准' });
/**
 * The metric names every captured answer of each source carried — the SAME names in the summary, in the trend and (source 7) in every row of the coupon list (captured 2026-09-28: 14 names
 * for source 1 in 2 + 2 answers, 22 for source 7 in 2 + 2 answers and 5 list rows; the 14 are among the 22). analysis-common.mjs' rule applies: what every captured instance carries is
 * REQUIRED, so an answer that lacks one of these names is SCHEMA_MISMATCH — a metric that vanished is not "no data". A name the captures never carried is read and passed on (the page's
 * own enum names more metrics than these two sources carry).
 */
export const METRIC_NAMES = Object.freeze({
    all: Object.freeze([
        'coupon_apply_cnt', 'coupon_use_cnt', 'market_discount_amt', 'market_exposure_conversion_rate', 'market_order_user_cnt', 'market_pay_amount', 'market_pay_amount_per_user',
        'market_product_config_rate', 'market_product_detail_user_cnt', 'market_product_show_user_cnt', 'market_rate', 'market_shop_discount_amount', 'market_sku_num_cnt', 'market_sku_order_cnt',
    ]),
    coupon: Object.freeze([
        'coupon_apply_cnt', 'coupon_use_cnt', 'coupon_use_rate', 'market_avg_discount_rate', 'market_discount_amt', 'market_exposure_conversion_rate', 'market_order_user_cnt', 'market_pay_amount',
        'market_pay_amount_per_user', 'market_product_config_rate', 'market_product_detail_user_cnt', 'market_product_show_user_cnt', 'market_rate', 'market_roi_rate', 'market_shop_discount_amount',
        'market_sku_num_cnt', 'market_sku_order_cnt', 'smart_coupon_avg_discount_rate', 'smart_coupon_traction_amount', 'smart_coupon_traction_amount_per_user', 'smart_coupon_traction_order_cnt',
        'smart_coupon_traction_user_cnt',
    ]),
});

/** The page's names of the marketing tools (source_type → 单品直降 …), for a composition entry. */
export const TOOL_NAMES = Object.freeze({ 2: '单品直降', 3: '新人礼金', 4: '赠品', 5: '多件优惠', 6: '多单立减', 7: '优惠券', 8: '评价有礼' });

/** The date_range TEXT of a window, exactly as the page writes it (key order included): both times at Beijing midnight. */
export function dateRange(w) {
    const stamp = (day) => `${day.replace(/-/g, '/')} 00:00:00`;
    const epoch = (day) => Date.parse(`${day}T00:00:00+08:00`) / 1000;
    return JSON.stringify({ end_time_str: stamp(w.end), start_time_str: stamp(w.begin), start_time: epoch(w.begin), end_time: epoch(w.end) });
}

/** `--source` as { source, sourceType }: all (1) or coupon (7), by name or by number; anything else is a usage error made by the caller. */
export function sourceOf(value) {
    const v = value === undefined ? 'all' : value;
    if (typeof v === 'string' && Object.hasOwn(SOURCES, v)) return { source: v, sourceType: SOURCES[v] };
    const byNumber = Object.entries(SOURCES).find(([, n]) => String(n) === v);
    return byNumber ? { source: byNumber[0], sourceType: byNumber[1] } : null;
}

/**
 * A figure { val, ratio, val_type } as { value, text, valueType, unit, percent }: `value` the platform's number (null when the val_type is none of Number / Price / Ratio / FLOAT: the page prints
 * "-" for those, so a 0 next to them is not a figure), `text` the platform's own text ("" is null), `unit` count | fen | rate | number, `percent` the rate's percentage (val / 100) and null otherwise.
 */
export function figure(x, what) {
    if (!isObject(x)) throw mismatch(what, 'a figure is not an object');
    const type = needInteger(x, 'val_type', what);
    const val = needNumber(x, 'val', what);
    if (typeof x.ratio !== 'string') throw mismatch(what, `"ratio" is ${x.ratio === undefined ? 'missing' : 'not a string'}`);
    if (!Object.hasOwn(FIGURE_TYPES, type)) return { value: null, text: null, valueType: type, unit: null, percent: null };
    return { value: val, text: x.ratio === '' ? null : x.ratio, valueType: type, unit: FIGURE_TYPES[type], percent: type === 3 ? val / 100 : null };
}

/** One metric of stats_data: { metric, label, value, change (compare_data + the platform's ratio_trend), rate (rate_data), industry, series (data_val_list as sent) }. Exported for tests. */
export function metricOf(name, m, what) {
    const w = `${what} ${name}`;
    if (!isObject(m)) throw mismatch(what, `metric "${name}" is not an object`);
    let industry = null;
    if (m.industry_data !== null && m.industry_data !== undefined) {
        const d = needObject(m, 'industry_data', w);
        industry = { level: needInteger(d, 'level', `${w} industry_data`), name: needString(d, 'industry_name', `${w} industry_data`), value: figure(d.data, `${w} industry_data data`) };
    } else if (m.industry_data === undefined) {
        throw mismatch(w, '"industry_data" is missing (every metric carried it, as null or an object)');
    }
    return {
        metric: name, label: needString(m, 'field_name', w), value: figure(m.val, `${w} val`),
        change: { ...figure(m.compare_data, `${w} compare_data`), trend: needInteger(m, 'ratio_trend', w) },
        rate: figure(m.rate_data, `${w} rate_data`), industry, series: rowsField(m, 'data_val_list', w),
    };
}

/**
 * `names` must hold every metric name the captures carried for `source` ('all' | 'coupon', see METRIC_NAMES): a missing one is SCHEMA_MISMATCH naming the first few — a metric that
 * vanished from the answer is not "no data", and a caller that looks one up must not find it silently absent. Names the captures never carried are allowed. Exported for tests.
 */
export function needMetricNames(names, source, what) {
    if (!Object.hasOwn(METRIC_NAMES, source)) throw new TypeError(`needMetricNames: the source is all or coupon, not ${String(source)}`);
    const want = METRIC_NAMES[source];
    const have = new Set(names);
    const missing = want.filter((n) => !have.has(n));
    if (missing.length > 0) {
        throw mismatch(what, `${missing.length} of the ${want.length} metrics every captured answer of this source carried ${missing.length === 1 ? 'is' : 'are'} missing (${missing.slice(0, 3).join(', ')}${missing.length > 3 ? ', …' : ''})`);
    }
}

/** The metrics of a stats_data object: every name the captures carried for `source` (14 for all, 22 for coupon), in the answer's own order, and any the captures never carried. */
export function metricsOf(stats, what, source) {
    const names = Object.keys(stats);
    needMetricNames(names, source, what);
    return names.map((n) => metricOf(n, stats[n], what));
}

const isoDay = (seconds) => new Date(seconds * 1000 + 8 * 3600e3).toISOString().slice(0, 10);

/** The series every captured trend metric carried: 0 (本店铺, the shop's own), 2 (同行标杆), 3 (同行基准). Series 1 (同行顶尖) was absent on market_pay_amount_per_user in both sources' captures, so it may be absent. */
export const REQUIRED_SERIES = Object.freeze(['0', '2', '3']);

/**
 * One metric of the trend answer: { metric, label, series: [{ key, name, points: [{ date, timestamp, value }] }], sources }. `days` are the window's days (YYYY-MM-DD). Every point is dated by its OWN timestamp
 * (it must be a Beijing midnight); a series is accepted when its days are consecutive days of the window, in order - so it may hold fewer days than the window (the night of 2026-10-10: the shop's own series ended
 * a day before the window did) - and a point on a day outside the window, a gap, a repeated day or a day out of order is SCHEMA_MISMATCH. A series with no point is empty. Exported for tests.
 */
export function trendMetricOf(name, m, what, days) {
    const w = `${what} ${name}`;
    if (!isObject(m)) throw mismatch(what, `metric "${name}" is not an object`);
    const trend = needObject(m, 'data_trend', w);
    for (const key of REQUIRED_SERIES) {
        if (!Object.hasOwn(trend, key)) throw mismatch(w, `"data_trend" has no series ${key} (${SERIES_NAMES[key]}): every captured metric carried it (only series 1 was ever absent)`);
    }
    const series = Object.keys(trend).map((key) => {
        if (!/^[0-3]$/.test(key)) throw mismatch(w, `"data_trend" has a series "${key.slice(0, 12)}" the page's enum does not name (0 … 3)`);
        const sw = `${w} series ${key}`;
        const list = rowsField(trend, key, w);
        let before = -1; // the index in `days` of the previous point
        const points = list.map((p, i) => {
            const pw = `${sw} point ${i}`;
            if (!isObject(p)) throw mismatch(sw, `point ${i} is not an object`);
            const timestamp = needInteger(p, 'timestamp', pw);
            if ((timestamp + 8 * 3600) % 86400 !== 0) throw mismatch(w, `series ${key} point ${i} is not at Beijing midnight (a trend point is a day)`);
            const date = isoDay(timestamp);
            const at = days.indexOf(date);
            if (at < 0) throw mismatch(w, `series ${key} point ${i} is the day ${date}, which is not a day of the window (${days[0]} … ${days.at(-1)})`);
            if (i > 0 && at !== before + 1) throw mismatch(w, `series ${key} point ${i} is the day ${date}, not the day after point ${i - 1} (${days[before]}): the days of a series are consecutive`);
            before = at;
            return { date, timestamp, value: figure(p.data, `${pw} data`) };
        });
        return { key: Number(key), name: SERIES_NAMES[key], points };
    });
    const sources = rowsField(m, 'data_source_list', w).map((s, i) => {
        const sw = `${w} data_source_list[${i}]`;
        if (!isObject(s)) throw mismatch(w, `data_source_list[${i}] is not an object`);
        const sourceType = needInteger(s, 'source_type', sw);
        return { sourceType, name: Object.hasOwn(TOOL_NAMES, sourceType) ? TOOL_NAMES[sourceType] : null, value: figure(s.data, `${sw} data`) };
    });
    return { metric: name, label: needString(m, 'field_name', w), series, sources };
}

/**
 * The series of a trend that hold fewer days than the window: one entry for each series key and run of days held - { key, name, from, to, days, metrics } with the metrics (in the answer's order) whose series
 * holds exactly that run - ordered by series, then by the days held. A series with no point at all is empty, not short, and is not listed. `metrics` are trendMetricOf's results, `days` the window's days.
 */
export function shortSeriesOf(metrics, days) {
    const groups = new Map();
    for (const m of metrics) {
        for (const s of m.series) {
            if (s.points.length === 0 || s.points.length >= days.length) continue;
            const from = s.points[0].date;
            const to = s.points.at(-1).date;
            const id = `${s.key} ${from} ${to}`;
            if (!groups.has(id)) groups.set(id, { key: s.key, name: s.name, from, to, days: s.points.length, metrics: [] });
            groups.get(id).metrics.push(m.metric);
        }
    }
    return [...groups.values()].sort((a, b) => a.key - b.key || (a.from < b.from ? -1 : a.from > b.from ? 1 : 0) || (a.to < b.to ? -1 : a.to > b.to ? 1 : 0));
}

/** The one stderr note for the short series of a trend (shortSeriesOf): the window, and for each group the days its series holds and on how many of the `total` metrics. */
export function shortSeriesNote(label, days, short, total) {
    const count = (n) => `${n} ${n === 1 ? 'day' : 'days'}`;
    const groups = short.map((g) => `series ${g.key} (${g.name}) holds ${g.from} … ${g.to} (${count(g.days)}) on ${g.metrics.length} of ${total} metrics`);
    return `[TREND_SERIES_SHORT] ${label}: the window is ${days[0]} … ${days.at(-1)} (${count(days.length)}), but ${groups.join('; ')} — every point is labelled by its own timestamp, trend.shortSeries lists the short series`;
}
