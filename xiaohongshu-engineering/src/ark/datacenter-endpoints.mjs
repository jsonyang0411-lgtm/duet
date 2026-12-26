// 数据中心 pages that read through endpoints of their own instead of the block gateway (captured 2026-10-08, one capture per page; each request below is the one the page sent):
//
//   实时商品  GET  /api/edith/business_data/realtime_item_v2?displayViewType=2&orderField=payGmv&sortType=desc&pageNo=1&pageSize=10&total=0&filterValue=
//             → {count, statisticsDate "HH:MM:SS", response: {success}, items: [{itemInfo: {itemId, spuId, firstSkuId, name, image, firstCategoryName, secondCategoryName,
//               inventory, buyable}, data: {<metric>: "12" | "0.0" | …, id, inventory}}]}  — today so far, as of the time it states. displayViewType 2 is the page's 商品 (SPU) view.
//   店铺主页  POST /api/edith/business_data/seller/core/page/flow       {dateSelectType, dateType, userType: 'all', cycle: 0}  the 进店转化 funnel
//             POST /api/edith/business_data/seller/page/source/advice  {dateSelectType, dateType, cycle: 0, userType: 'all'}  支付金额 by entrance page (他人页 / 订单列表页 / 其他页面)
//             → {statisticsDate "YYYYMMDD", response: {success}, <metric>: {key, name, current: "…", increaseRate: "…", managementRecommendationList?: [advice]}}
//   总览     GET  /api/edith/business_data/realtime_overview_v2  → {current: {<metric>: "…" | null}, compared: {…}, statisticsDate "HH:MM:SS"}  the 实时数据 cards
//             GET  /api/edith/business_data/realtime_trend_v2?chartType=2&label=<metric>  → {current: [24 hours], compared: [24 hours], statisticsDate}  the hourly chart
//   市场     POST /api/edith/business/data/live/tops/filter     (no body)  → {response, category: [{id, name, childCategory: [{id, name}]}]}
//             POST /api/edith/business/data/top/live/data/search {searchName, topsType, timeWindow, sellerType, isSimilar, page, size} → {response, topDatatList: [], total}
//             POST /api/edith/business/data/top/live/self/data   the same without page / size → {response, selfData?}
//
// Their figures come as TEXT ("12", "0.0", "null"): a figure is read as a number, the texts "null", "" and "-" as missing (null) — counted and said, never turned into 0 — and any other
// text is a problem. What their units are: a column of the 实时商品 table and of the 店铺主页 cards has the display type its page code declares (reference/datacenter-metrics.json, the
// same table the blocks use), else none (unit null, a name hint marked inferred). The platform's own advice (managementRecommendationList) is passed through as its text, labelled as
// the platform's: nothing here acts on it. Pure: builders and readers; nothing is sent here.

import { XhsError } from '../errors.mjs';
import { addDays, todayInShanghai } from '../dates.mjs';
import { columnInfo, periodOf } from './datacenter-semantics.mjs';

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export const ENDPOINTS = Object.freeze({
    realtimeItems: Object.freeze({ method: 'GET', path: 'edith:/business_data/realtime_item_v2', label: '实时商品列表', evidence: 'the 实时商品 page (app-datacenter/good-data/real-time) on load, captured 2026-10-08; page code chunk 7647 `rt` → REALTIME_ITEM_V2' }),
    pageFlow: Object.freeze({ method: 'POST', path: 'edith:/business_data/seller/core/page/flow', label: '店铺页进店转化漏斗', evidence: 'the 店铺主页 page on load, captured 2026-10-08; page code module 19485 `cx` (BUSINESS_DATA_SELLER_CORE_PAGE_FLOW), used only to show the funnel' }),
    sourceAdvice: Object.freeze({ method: 'POST', path: 'edith:/business_data/seller/page/source/advice', label: '各入口页的支付金额', evidence: 'the 店铺主页 page on load, captured 2026-10-08; page code module 19485 `_d` (BUSINESS_DATA_SELLER_PAGE_SOURCE_ADVICE), used only to show the entrance cards' }),
    realtimeOverview: Object.freeze({ method: 'GET', path: 'edith:/business_data/realtime_overview_v2', label: '实时数据卡片', evidence: 'the 总览 page (app-datacenter/overview) on load, captured 2026-10-08; page code chunk 6477 (REALTIME_OVERVIEW: the cards take current[key] and compared[key])' }),
    realtimeTrend: Object.freeze({ method: 'GET', path: 'edith:/business_data/realtime_trend_v2', label: '实时分时段数据', evidence: 'the 总览 page on load (chartType 2, label of the first card), captured 2026-10-08; page code chunk 6477 (chartType 2 分时段累计图, 1 分时段趋势图; label the chosen card)' }),
    itemCategories: Object.freeze({ method: 'GET', path: 'edith:/business_data/item/catagory', label: '商品类目选项', evidence: 'the 商品总览 page on load (?date=<yesterday>), captured 2026-10-08; page code chunk 7647 `d1` (SELLER_ITEM_CATEGORY): the options of the category cascader of the 商品排行 and the 商品评价 list' }),
    rankFilter: Object.freeze({ method: 'POST', path: 'edith:/business/data/live/tops/filter', label: '直播榜的类目筛选项', evidence: 'the 市场 / 直播榜 page on load (no body), captured 2026-10-08; page code chunk 8960 (LIVE_TOPS_FILTER)' }),
    rankSearch: Object.freeze({ method: 'POST', path: 'edith:/business/data/top/live/data/search', label: '直播榜', evidence: 'the 市场 / 直播榜 page on load, captured 2026-10-08; page code chunk 8960 (TOP_LIVE_DATA_SEARCH, the ranking table)' }),
    rankSelf: Object.freeze({ method: 'POST', path: 'edith:/business/data/top/live/self/data', label: '本店在直播榜上的一行', evidence: 'the 市场 / 直播榜 page on load, captured 2026-10-08; page code chunk 8960 (TOP_LIVE_SELF_DATA, the shop\'s own row above the table)' }),
});

/** The columns of the 实时商品 table, in the page's order (page code chunk 3922: the 21 columns a user can show; the first ten are shown by default). */
export const REALTIME_COLUMNS = Object.freeze([
    ['payGmv', '支付金额'], ['payUserNum', '支付买家数'], ['payGoodsCnt', '支付件数'], ['payPkgNum', '支付订单数'], ['pct', '客单价'], ['goodsUv', '商品访客数'], ['goodsPv', '商品访问量'],
    ['cartUserNum', '加购人数'], ['cartGoodsCnt', '加购件数'], ['wishlistUserNum', '加入心愿单人数'], ['upr', '支付转化率(人数)'], ['uprPv', '支付转化率(次数)'], ['payRefundAmt', '退款金额(支付时间)'],
    ['payRefundRate', '退款率(支付时间)'], ['payRefundPkgCnt', '退款订单数(支付时间)'], ['payRefundRateBeforeShip', '发货前退款率(支付时间)'], ['payRefundRateAfterShip', '发货后退款率(支付时间)'],
    ['payNetAmt', '退款后支付金额(支付时间)'], ['refundPayGmv', '退款金额(退款时间)'], ['refundUserNum', '退款买家数(退款时间)'], ['refundPkgNum', '退款订单数(退款时间)'],
]);
/** What an item's `itemInfo` carries (all nine on every row of the capture). `image` is a URL: left out unless --full. */
const ITEM_INFO = Object.freeze(['itemId', 'spuId', 'firstSkuId', 'name', 'image', 'firstCategoryName', 'secondCategoryName', 'inventory', 'buyable']);
/** The fields of an item's `data` that are not figures: `id` (the item id again) and `inventory` (the stock again, as text). */
const ITEM_DATA_IDS = Object.freeze(['id', 'inventory']);

/** The sort fields the 实时商品 table offers (its 21 columns are sortable). */
export const REALTIME_SORTS = Object.freeze(REALTIME_COLUMNS.map(([k]) => k));

const MISSING_TEXT = new Set(['', '-', 'null']);
/** A figure as the platform sends it — "12", "0.0", 12, "null" — read: {value} for a number, {value: null, missing: true} for a missing one, {value: null, bad: true} for anything else. */
export function figure(v) {
    if (v === null) return { value: null, missing: true };
    if (typeof v === 'number') return Number.isFinite(v) ? { value: v } : { value: null, bad: true };
    if (typeof v !== 'string') return { value: null, bad: true };
    const s = v.trim();
    if (MISSING_TEXT.has(s)) return { value: null, missing: true };
    if (/^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(s)) return { value: Number(s) };
    return { value: null, bad: true };
}

/** An answer whose inner `response.success` is not true is the platform saying no — not data. */
function innerSuccess(data, what) {
    if (!isObject(data)) throw changed(`${what}: the answer's data is not an object`);
    if (!isObject(data.response) || typeof data.response.success !== 'boolean') throw changed(`${what}: the answer has no response.success`);
    if (data.response.success !== true) throw new XhsError('PLATFORM_ERROR', `${what}: the platform answered response.success false`, { hint: 'Nothing was returned for it; the outer answer was ok. Try again later or read the page.' });
}

// ── 实时商品 ──

/** The query the 实时商品 page sends: its SPU view, the sort, the page, `total` (the page echoes the count it has, 0 before the first answer) and its search box (empty by default). */
export function realtimeQuery({ page = 1, size = 10, order = { field: 'payGmv', dir: 'desc' }, total = 0, search = '' } = {}) {
    return { displayViewType: 2, ...(order ? { orderField: order.field, sortType: order.dir } : {}), pageNo: page, pageSize: size, total, filterValue: search };
}

/**
 * The 实时商品 answer, read strictly: every item has its nine itemInfo fields and every figure of the page's 21 columns; a figure is a number, or missing ("null", "", "-": counted per
 * column), never anything else; `data.id` is the item id and `data.inventory` the stock of itemInfo (else a problem). `ask`: {page, size, order}. `now`: the run's clock (the answer's
 * statisticsDate is a time of day today, Beijing).
 */
export function readRealtimeItems(data, { ask = {}, now = new Date(), full = false } = {}) {
    innerSuccess(data, '实时商品');
    if (!Array.isArray(data.items)) throw changed('实时商品: the answer has no items list; a missing list is not an empty result');
    if (!Number.isInteger(data.count) || data.count < 0) throw changed(`实时商品: the answer's count ${JSON.stringify(data.count)} is not a row count`);
    const problems = [];
    const notes = [];
    const period = periodOf({ dateType: -1 }, data.statisticsDate, now);
    problems.push(...period.problems);
    const keys = REALTIME_COLUMNS.map(([k]) => k);
    const missing = {};
    const bad = {};
    const extraKeys = new Set();
    const rows = data.items.map((item, i) => {
        if (!isObject(item) || !isObject(item.itemInfo) || !isObject(item.data)) throw changed(`实时商品: item ${i} is not {itemInfo, data}`);
        for (const f of ITEM_INFO) if (!(f in item.itemInfo)) throw changed(`实时商品: item ${i} has no itemInfo.${f}`);
        for (const k of [...keys, ...ITEM_DATA_IDS]) if (!(k in item.data)) throw changed(`实时商品: item ${i} has no figure ${k}; a missing figure is not zero`);
        const row = {};
        for (const f of ITEM_INFO) if (full || f !== 'image') row[f] = item.itemInfo[f];
        for (const k of Object.keys(item.data)) if (!keys.includes(k) && !ITEM_DATA_IDS.includes(k)) extraKeys.add(k);
        for (const k of [...keys, ...extraKeys]) {
            if (!(k in item.data)) continue;
            const f = figure(item.data[k]);
            row[k] = f.value;
            if (f.missing) missing[k] = (missing[k] ?? 0) + 1;
            if (f.bad) bad[k] = (bad[k] ?? 0) + 1;
        }
        if (String(item.data.id) !== String(item.itemInfo.itemId)) problems.push(`item ${i}: data.id is not its itemInfo.itemId`);
        if (figure(item.data.inventory).value !== item.itemInfo.inventory) problems.push(`item ${i}: data.inventory is not its itemInfo.inventory`);
        return row;
    });
    for (const [k, n] of Object.entries(bad)) problems.push(`column ${k} holds ${n} value(s) that are neither a number nor a missing mark`);
    const extras = [...extraKeys].sort();                  // the platform's key order varies from answer to answer: the answer-only figures are listed in a fixed order
    const expected = Math.max(0, Math.min(ask.size ?? rows.length, data.count - ((ask.page ?? 1) - 1) * (ask.size ?? rows.length)));
    if (rows.length !== expected) problems.push(`page ${ask.page ?? 1} of size ${ask.size} should hold ${expected} of ${data.count} rows, it holds ${rows.length}`);
    let order = null;
    if (ask.order) {
        const values = rows.map((r) => r[ask.order.field]).filter((v) => typeof v === 'number');
        let sorted = values.length < 2 ? null : true;                       // fewer than two numbers show no order: nothing checked
        for (let i = 1; i < values.length; i += 1) if (ask.order.dir === 'asc' ? values[i] < values[i - 1] : values[i] > values[i - 1]) sorted = false;
        order = { field: ask.order.field, dir: ask.order.dir, checked: values.length, sorted, ...(sorted === null ? { unverified: values.length === 0 ? 'no row with a number in that column' : 'one row: no order to see' } : {}) };
        if (sorted === false) problems.push(`the rows are not in ${ask.order.dir} order of ${ask.order.field} — the platform did not apply the sort`);
    }
    const names = Object.fromEntries(REALTIME_COLUMNS);
    const columns = [...keys, ...extras].map((k) => ({ ...columnInfo({ key: k, name: names[k] ?? null }, 'metric'), declaredByPage: k in names }));
    const unitCoverage = { metrics: columns.length, withUnit: columns.filter((c) => c.unit !== null).length, hinted: columns.filter((c) => c.unit === null && c.unitHint).length };
    if (extras.length) notes.push(`the answer carries figure(s) the page does not show (${extras.join(', ')}): returned, without a name; their unit is only what the page code declares for the key elsewhere`);
    notes.push('figures come as text and are read as numbers; "null", "" and "-" are missing (null), not 0');
    if (!full) notes.push('itemInfo.image (a picture URL) left out: --full returns it');
    return {
        endpoint: 'realtimeItems', statisticsDate: data.statisticsDate ?? null, period, count: data.count, columns, unitCoverage, rows,
        nullCells: { total: Object.values(missing).reduce((a, b) => a + b, 0), byColumn: missing }, checks: { order }, problems, notes,
    };
}

// ── 总览：实时 ──

/** The 实时数据 cards of the 总览 page, in its order (page code chunk 6477 `eK`: key, name, metric id); the answer carries 33 figures, the page shows these nine. */
export const REALTIME_CARDS = Object.freeze([
    ['seller_real_income_amt', '支付金额'], ['note_seller_real_income_amt', '笔记支付金额'], ['live_seller_real_income_amt', '直播支付金额'], ['card_seller_real_income_amt', '商品卡支付金额'],
    ['deal_order_cnt', '支付订单数'], ['deal_user_num', '支付买家数'], ['card_click_user_num', '商品访客数'], ['payRefundAmt', '退款金额(支付时间)'], ['refund_amt', '退款金额(退款时间)'],
]);
/** The hourly chart's two forms (page code chunk 6477 `eE`): 分时段累计图 (chartType 2, the page's default) and 分时段趋势图 (1). */
export const REALTIME_CHARTS = Object.freeze({ cumulative: 2, hourly: 1 });

/** The query of the hourly chart: its form and the card it is drawn for (the page's first card by default). */
export const realtimeTrendQuery = ({ chart = 'cumulative', metric = 'seller_real_income_amt' } = {}) => ({ chartType: REALTIME_CHARTS[chart], label: metric });

/** Read a map of text figures: {key: {value, missing?, bad?}}; `need` keys must be present (a figure the page shows that is not in the answer is a changed answer). */
function figures(map, what, need) {
    if (!isObject(map)) throw changed(`${what} is not an object`);
    for (const k of need) if (!(k in map)) throw changed(`${what} has no figure ${k}; a missing figure is not zero`);
    return Object.fromEntries(Object.entries(map).map(([k, v]) => [k, figure(v)]));
}

/**
 * The 实时数据 cards, read strictly: `current` is today so far, as of the time of day the answer states; `compared` is YESTERDAY'S WHOLE DAY — not the same hours (2026-10-08: each of
 * four figures equalled the last hour of yesterday's cumulative series, and the visitors at the current hour of yesterday differed). Today-so-far against a whole day is not like for
 * like; the page labels it 昨日. One row per figure: the page's nine first, in its order, then the answer's others (sorted: the platform's key order varies).
 */
export function readRealtimeOverview(data, { now = new Date() } = {}) {
    if (!isObject(data)) throw changed('实时数据卡片: the answer\'s data is not an object');
    const cards = REALTIME_CARDS.map(([k]) => k);
    const today = figures(data.current, '实时数据卡片 current', cards);
    const yesterday = figures(data.compared, '实时数据卡片 compared', cards);
    const problems = [];
    const period = periodOf({ dateType: -1 }, data.statisticsDate, now);
    problems.push(...period.problems);
    const names = Object.fromEntries(REALTIME_CARDS);
    const others = [...new Set([...Object.keys(today), ...Object.keys(yesterday)])].filter((k) => !cards.includes(k)).sort();
    const missing = {};
    const rows = [...cards, ...others].map((k) => {
        const t = today[k] ?? { value: null, absent: true };
        const y = yesterday[k] ?? { value: null, absent: true };
        for (const [which, f] of [['today', t], ['yesterday', y]]) {
            if (f.bad) problems.push(`${k} (${which}) is neither a number nor a missing mark`);
            if (f.missing || f.absent) missing[k] = (missing[k] ?? 0) + 1;
        }
        const info = columnInfo({ key: k, name: names[k] ?? null }, 'metric');
        return { metric: k, name: names[k] ?? null, shownByPage: k in names, today: t.value, yesterday: y.value, unit: info.unit, unitLabel: info.label, unitSource: info.source, ...(info.unitHint ? { unitHint: info.unitHint } : {}) };
    });
    const notes = [
        `today: today so far, as of ${data.statisticsDate} Beijing; yesterday (the platform's "compared"): yesterday's WHOLE day, not the same hours — today-so-far against a whole day is not like for like (the page labels it 昨日)`,
        `the answer carries ${others.length} figure(s) the page does not show (${others.slice(0, 6).join(', ')}${others.length > 6 ? ', …' : ''}): returned, without a name`,
        'figures come as text and are read as numbers; null, "null", "" and "-" are missing, not 0',
    ];
    return { endpoint: 'realtimeOverview', statisticsDate: data.statisticsDate ?? null, period, rows, nullCells: { total: Object.values(missing).reduce((a, b) => a + b, 0), byColumn: missing }, problems, notes };
}

/**
 * The hourly chart: 24 hours of today (`current`) and of yesterday (`compared`), each hour every figure of the cards (`label` only picks the line the page draws). chartType 2 adds the
 * hours up (分时段累计图): a cumulative figure never falls — a fall is reported for the cards' money and count figures. Today's hours after the current one carry no figures (missing:
 * the hour has not happened), any earlier hour without them is a problem. `cards` (the 实时数据 cards of the same run, when read): yesterday's last hour of a cumulative chart must be
 * yesterday's card figure, today's latest hour today's card figure (a difference there is only noted: real time moves between the two requests).
 */
export function readRealtimeTrend(data, { chart = 'cumulative', metric = 'seller_real_income_amt', now = new Date(), cards = null } = {}) {
    if (!isObject(data) || !Array.isArray(data.current) || !Array.isArray(data.compared)) throw changed('实时分时段数据: the answer has no current / compared lists; a missing list is not an empty result');
    const problems = [];
    const notes = [];
    const period = periodOf({ dateType: -1 }, data.statisticsDate, now);
    problems.push(...period.problems);
    const hourNow = /^\d{2}:/.test(String(data.statisticsDate)) ? Number(String(data.statisticsDate).slice(0, 2)) : null;
    const hours = (list, what) => list.map((row, i) => {
        if (!isObject(row) || typeof row.dtm !== 'string' || !/^\d{2}$/.test(row.dtm)) throw changed(`实时分时段数据 ${what} row ${i} has no hour (dtm "00".."23")`);
        return row;
    });
    const cur = hours(data.current, 'current');
    const prev = hours(data.compared, 'compared');
    const want = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
    for (const [what, list] of [['today', cur], ['yesterday', prev]]) if (list.map((r) => r.dtm).join() !== want.join()) problems.push(`the ${what} hours are not 00…23 (${list.length}: ${list[0]?.dtm}…${list[list.length - 1]?.dtm})`);
    const keys = [...new Set([...cur, ...prev].flatMap((r) => Object.keys(r)).filter((k) => k !== 'dtm'))].sort();
    if (!keys.includes(metric)) throw changed(`实时分时段数据 has no figure ${metric} (the card the chart is drawn for)`);
    const rows = want.map((h) => {
        const t = cur.find((r) => r.dtm === h) ?? { dtm: h };
        const y = prev.find((r) => r.dtm === h) ?? { dtm: h };
        const future = hourNow !== null && Number(h) > hourNow;
        const tHas = Object.keys(t).length > 1;
        if (!tHas && !future) problems.push(`today's hour ${h} has no figures, and it has happened`);
        if (Object.keys(y).length <= 1) problems.push(`yesterday's hour ${h} has no figures`);
        const out = { hour: h, ...(future ? { notYetHappened: true } : {}) };
        for (const k of keys) {
            const ft = tHas ? figure(t[k] ?? null) : { value: null };
            const fy = figure(y[k] ?? null);
            if (ft.bad || fy.bad) problems.push(`${k} at ${h} is neither a number nor a missing mark`);
            out[k] = ft.value;
            out[`${k}__yesterday`] = fy.value;
        }
        return out;
    });
    if (chart === 'cumulative') {
        const money = new Set(REALTIME_CARDS.map(([k]) => k));
        for (const k of keys.filter((x) => money.has(x))) {
            for (const [what, suffix] of [['today', ''], ['yesterday', '__yesterday']]) {
                const vals = rows.filter((r) => !(suffix === '' && r.notYetHappened)).map((r) => r[`${k}${suffix}`]).filter((v) => typeof v === 'number');
                if (vals.some((v, i) => i > 0 && v < vals[i - 1])) problems.push(`the cumulative ${k} falls during ${what} (a running total does not)`);
            }
        }
    }
    const checks = {};
    if (cards && chart === 'cumulative') {
        const card = cards.find((c) => c.metric === metric);
        const lastY = rows[23]?.[`${metric}__yesterday`];
        const seen = rows.filter((r) => !r.notYetHappened && typeof r[metric] === 'number');
        const lastT = seen.length ? seen[seen.length - 1][metric] : null;
        if (card) {
            checks.yesterdayWholeDay = { card: card.yesterday, lastHour: lastY, agree: card.yesterday === lastY };
            checks.todaySoFar = { card: card.today, latestHour: lastT, agree: card.today === lastT };
            if (!checks.yesterdayWholeDay.agree) problems.push(`yesterday's ${metric} on the card (${card.yesterday}) is not the last hour of yesterday's cumulative chart (${lastY})`);
            if (!checks.todaySoFar.agree) notes.push(`today's ${metric} on the card differs from the chart's latest hour: real time moves between the two requests`);
        }
    }
    notes.push(chart === 'cumulative' ? 'each hour holds the running total from 00:00 to the end of that hour (分时段累计图)' : 'each hour holds that hour alone (分时段趋势图)');
    notes.push(`hours after ${hourNow ?? '?'}:00 today have not happened: no figures (null), not zeros; <key>__yesterday is the same hour yesterday`);
    const info = columnInfo({ key: metric, name: Object.fromEntries(REALTIME_CARDS)[metric] ?? null }, 'metric');
    return { endpoint: 'realtimeTrend', statisticsDate: data.statisticsDate ?? null, period, chart, metric, metricUnit: { unit: info.unit, label: info.label, source: info.source }, rows, checks, problems, notes };
}

// ── 商品类目选项 ──

/** The query of the category options: yesterday (Beijing), as the 商品总览 page asks it. */
export const itemCategoriesQuery = (now = new Date()) => ({ date: addDays(todayInShanghai(now), -1) });

/** The category options: {catagorys: {<一级类目>: [<二级类目>…]}} (the platform's spelling) → [{name, children: [name…]}]. A first-level name may itself hold "/" (服饰配件/皮带/帽子/围巾). */
export function readItemCategories(data) {
    innerSuccess(data, '商品类目选项');
    if (!isObject(data.catagorys)) throw changed('商品类目选项: the answer has no catagorys map');
    return Object.entries(data.catagorys).map(([name, children]) => {
        if (!Array.isArray(children) || children.some((c) => typeof c !== 'string')) throw changed(`商品类目选项: the second-level categories of ${JSON.stringify(name)} are not a list of names`);
        return { name, children: [...children] };
    });
}

// ── 店铺主页 ──

/** The order the page shows the cards in (its funnel: 访问 → 点击 → 支付 and the rates between; its entrance cards: 他人页, 订单列表页, 其他页面); a card it does not name comes after. */
const CARD_ORDER = Object.freeze({
    pageFlow: ['visitUserNum', 'goodsClickUserNum', 'directPayUserNum', 'pvClickRate', 'clickPayRate', 'pcPayRate'],
    sourceAdvice: ['personalPageGmv', 'orderPageGmv', 'extraPageGmv'],
});

/** The body the 店铺主页 page posts to both endpoints: its date, all visitors, the default cycle. */
export const homepageBody = (dateFields) => ({ dateSelectType: dateFields.dateSelectType, dateType: dateFields.dateType, userType: 'all', cycle: 0 });

const ADVICE_TEXT = Object.freeze(['title', 'subTitle']);
/** A card of the 店铺主页 answers: {key, name, current, increaseRate, managementRecommendationList?}. */
function readCard(prop, card, what, full) {
    if (!isObject(card)) throw changed(`${what}: ${prop} is not an object`);
    for (const f of ['key', 'name', 'current', 'increaseRate']) if (!(f in card)) throw changed(`${what}: ${prop} has no ${f}; a missing figure is not zero`);
    const value = figure(card.current);
    const change = figure(card.increaseRate);
    const advice = card.managementRecommendationList;
    if (advice !== undefined && !Array.isArray(advice)) throw changed(`${what}: ${prop}.managementRecommendationList is not a list`);
    return {
        metric: prop, key: card.key, name: card.name, value: value.value, increaseRate: change.value,
        ...(value.missing ? { valueMissing: true } : {}), ...(change.missing ? { increaseRateMissing: true } : {}),
        ...(value.bad || change.bad ? { bad: true } : {}),
        ...(advice ? { platformAdvice: advice.map((a) => (full ? a : Object.fromEntries(ADVICE_TEXT.filter((f) => f in a).map((f) => [f, a[f]])))) } : {}),
    };
}

/**
 * One of the two 店铺主页 answers, read strictly: every property besides statisticsDate and response is a card; each card's current and increaseRate are figures (text read as numbers,
 * "null" missing). `filterMap` is the date the page asked (the statistics date is held to it as for a block).
 */
export function readHomepageCards(data, endpoint, { filterMap, now = new Date(), full = false } = {}) {
    const what = ENDPOINTS[endpoint].label;
    innerSuccess(data, what);
    const problems = [];
    const notes = [];
    const period = periodOf(filterMap, data.statisticsDate, now);
    problems.push(...period.problems);
    const order = CARD_ORDER[endpoint] ?? [];
    const rank = (k) => (order.includes(k) ? order.indexOf(k) : order.length);
    const props = Object.keys(data).filter((k) => k !== 'statisticsDate' && k !== 'response').sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));      // the platform's key order varies
    if (props.length === 0) throw changed(`${what}: the answer has no card`);
    const cards = props.map((p) => readCard(p, data[p], what, full));
    for (const c of cards) if (c.bad) problems.push(`card ${c.metric}: current or increaseRate is neither a number nor a missing mark`);
    const columns = cards.map((c) => ({ ...columnInfo({ key: c.metric, name: c.name }, 'metric') }));
    const unitCoverage = { metrics: columns.length, withUnit: columns.filter((c) => c.unit !== null).length, hinted: columns.filter((c) => c.unit === null && c.unitHint).length };
    const missing = cards.filter((c) => c.valueMissing).map((c) => c.metric);
    if (missing.length) notes.push(`${missing.length} card(s) have no figure (the platform sends the text "null"): ${missing.join(', ')} — missing, not 0`);
    notes.push('increaseRate is the change against the previous window as the page shows it (较上期); the answer carries no base value, so it is not checked here');
    if (cards.some((c) => c.platformAdvice)) notes.push(`platformAdvice is the platform's own advice text (title, subTitle${full ? '; --full: with its links' : '; its links and pictures only with --full'}), passed through: nothing here acts on it`);
    return { endpoint, statisticsDate: data.statisticsDate ?? null, period, columns, unitCoverage, cards, problems, notes };
}

// ── 市场 / 直播榜 ──

/** The ranking options the page offers (page code chunk 8960). */
export const RANK = Object.freeze({
    tops: Object.freeze({ grow: '增速榜', gmv: '成交榜', liveView: '人气榜' }),
    windows: Object.freeze([30, 90]),
    sellerTypes: Object.freeze(['个人店', '品牌店', '其他店']),
});

/** The body of the ranking (and, without page / size, of the shop's own row): what the page sends on load. */
export function rankBody({ tops = 'grow', window = 30, sellerType = '个人店', page, size } = {}) {
    return { searchName: '', topsType: tops, timeWindow: window, sellerType, isSimilar: false, ...(page !== undefined ? { page, size } : {}) };
}

/** The category options: {id, name, children: [{id, name}]}. */
export function readRankFilter(data) {
    innerSuccess(data, '直播榜的类目筛选项');
    if (!Array.isArray(data.category)) throw changed('直播榜的类目筛选项: the answer has no category list');
    return data.category.map((c, i) => {
        if (!isObject(c) || typeof c.id !== 'string' || typeof c.name !== 'string' || !Array.isArray(c.childCategory)) throw changed(`直播榜的类目筛选项: category ${i} is not {id, name, childCategory: []}`);
        return { id: c.id, name: c.name, children: c.childCategory.map((x, j) => {
            if (!isObject(x) || typeof x.id !== 'string' || typeof x.name !== 'string') throw changed(`直播榜的类目筛选项: category ${i} child ${j} is not {id, name}`);
            return { id: x.id, name: x.name };
        }) };
    });
}

/**
 * The ranking: its total and its rows. No row of it was ever returned for the account (the list was empty), so the rows are not read field by field — they come back only with --raw,
 * as the platform sent them (and the result is marked sensitive: a row is another shop's live room). The total is checked against the rows of the page asked.
 */
export function readRankSearch(data, { ask = {}, raw = false } = {}) {
    innerSuccess(data, '直播榜');
    if (!Number.isInteger(data.total) || data.total < 0) throw changed(`直播榜: the answer's total ${JSON.stringify(data.total)} is not a row count`);
    if (!Array.isArray(data.topDatatList)) {
        if (data.total === 0 && data.topDatatList === undefined) return { total: 0, rows: raw ? [] : null, read: 0, problems: [], notes: ['the list field is absent and the total is 0: an empty ranking'] };
        throw changed('直播榜: the answer has no topDatatList list; a missing list is not an empty result');
    }
    const problems = [];
    const expected = Math.max(0, Math.min(ask.size ?? data.topDatatList.length, data.total - ((ask.page ?? 1) - 1) * (ask.size ?? data.topDatatList.length)));
    if (data.topDatatList.length !== expected) problems.push(`page ${ask.page ?? 1} of size ${ask.size} should hold ${expected} of ${data.total} rows, it holds ${data.topDatatList.length}`);
    return {
        total: data.total, read: data.topDatatList.length, rows: raw ? data.topDatatList : null, problems,
        notes: [data.topDatatList.length ? 'the rows are withheld by default: no row of this ranking was seen before (their fields were never checked) and each is another shop\'s live room; --raw returns them as sent and marks the result sensitive' : 'the ranking is empty for this choice'],
    };
}

/** The shop's own row: absent when the shop is not on the ranking (the account's answer had none). Like the ranking's rows, never seen: only with --raw. */
export function readRankSelf(data, { raw = false } = {}) {
    innerSuccess(data, '本店在直播榜上的一行');
    const keys = Object.keys(data).filter((k) => k !== 'response');
    if (keys.length === 0) return { present: false, row: null, notes: ['the answer has no selfData: the shop has no row on this ranking (the page shows none)'] };
    if (!keys.every((k) => k === 'selfData') || !isObject(data.selfData)) throw changed(`本店在直播榜上的一行: the answer carries ${keys.join(', ')} — only selfData was expected`);
    return { present: true, row: raw ? data.selfData : null, fields: Object.keys(data.selfData), notes: ['the shop\'s row was never seen before: its fields are listed, its values only with --raw'] };
}
