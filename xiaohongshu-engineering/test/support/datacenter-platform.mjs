// A simulated 数据中心 gateway (POST butterfly/data) for the command-level tests. It answers with blocks built from the REAL block schemas (test/fixtures/datacenter-block-meta.json: the
// columns, their declared comparison figures and value types of the 59 blocks the pages read) and made-up numbers, and it behaves as the real platform was seen to (docs/VALIDATION.md §二十七):
//
//   * a rolling window answers a DISTINCT count (visitors, cart people, distinct refunded items, click rates, average durations) smaller than the sum of the days, a custom window answers
//     the sum of the days — everything else is the same either way;
//   * lastData is the previous window of the same length before it; ratio = value / lastData − 1 to four places; a rate or channel with no data is null, a real zero is 0;
//   * statisticsDate: the window's end for a rolling or custom window; a calendar week's overall block answers the last day with data, its trend the week's end (days that have not
//     happened show 0); a calendar month's trend is the last 12 complete months whichever month was asked;
//   * a trend has a row per day (recent_1: the last 7 days), a list is paged by `page`/`size`, sorted by orderBy (asc / desc), a tree list is paged by its leaf rows;
//   * the multi-block form carries `type` in the body and the first block's key in the query;
//   * real time (dateType -1): a time of day as the statistics date; the live lists state their days in extra.startDateDtm / endDateDtm, and outside real time answer statisticsDate "";
//   * a list whose page repeats its paging in the filter (pageNo / pageSize) must carry the same page in both (the simulator refuses a request where they differ);
//   * an aggregate request (requestBody.conditions, the 总览 page's 服务雷达) is answered as ONE block, the one the conditions name — the radar with count 0 beside its four rows;
//   * a row ECHOES the filter value it was asked with in the columns that carry it (ECHO: the carrier, the refund type, the business mode — as accountManageType for a
//     sellerManageType filter —, the anchor, the contract channel, the category names), as the platform was seen to; cfg.noEcho turns that off (a platform that ignored the filter).
// The 实时商品, 店铺主页 and 市场 endpoints are simulated too (endpointHandler): figures as text, "null" for a missing one, the inner response.success.
//
// The misbehaviours a test switches on (cfg) are the ones the commands must not be fooled by.

import fs from 'node:fs';
import { HttpTransport } from '../../src/http.mjs';
import { normalizeSession } from '../../src/session.mjs';
import { addDays, todayInShanghai } from '../../src/dates.mjs';
import { columnInfo } from '../../src/ark/datacenter-semantics.mjs';

export const META = JSON.parse(fs.readFileSync(new URL('../fixtures/datacenter-block-meta.json', import.meta.url), 'utf8'));
export const SESSION = normalizeSession({ cookie: 'a1=A1VALUE0123456789abc', a1: 'A1VALUE0123456789abc', b1: 'B1FINGERPRINT0123456', accessToken: 'AT-TOKEN0123456789' });
/** Beijing 16:00 on 2026-09-29: the last day with data is 2026-09-28. */
export const NOW = new Date('2026-09-29T08:00:00Z');

/** Metrics the platform counts DISTINCT (or averages): a rolling window answers less than the days added, a custom window the days added. */
export const DISTINCT = new Set(['goodsUv', 'cardGoodsUv', 'liveGoodsUv', 'cartUserNum', 'cardCartUserNum', 'refundItemNum', 'carrierNewGoodsImpUv', 'goodsClickRate', 'upr', 'cardUpr',
    'avgRefundSuccessDuration', 'avgLogisticsSignMinusPayDuration', 'avgPackageShipMinusPayDuration']);

const hash = (s) => { let x = 2166136261; for (const ch of s) { x ^= ch.charCodeAt(0); x = Math.imul(x, 16777619); } return x >>> 0; };
const dayValue = (block, key, day) => 1 + (hash(`${block}|${key}|${day}`) % 8);                 // 1..8: never 0, so a 0 in an answer is one the simulator meant
const round4 = (x) => Number(x.toFixed(4));
const dayList = (start, end) => { const out = []; for (let d = start; d <= end; d = addDays(d, 1)) out.push(d); return out; };
const monthEnd = (first) => addDays(new Date(Date.UTC(Number(first.slice(0, 4)), Number(first.slice(5, 7)), 1)).toISOString().slice(0, 10), -1);
const monthsBefore = (ym, n) => { const i = Number(ym.slice(0, 4)) * 12 + (Number(ym.slice(5, 7)) - 1) - n; return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`; };
const lastDay = (now) => addDays(todayInShanghai(now), -1);
/** The real-time answers' time of day (Beijing 16:00 is NOW; the platform answers a little before). */
export const NOW_TIME = '15:30:00';
/** The live lists that state their days in extra (startDateDtm / endDateDtm), as the captures show. */
export const EXTRA_WINDOW = new Set(['liveDataAnchorOverAll', 'liveDataAnchorItemList', 'liveDataAnchorRoomList', 'sellerLiveAnchorList', 'liveDataAnchorList', 'liveDataItemListV2',
    'anchorLivingRoomList', 'sellerLiveDetailData', 'sellerLiveAnchorDataOverall']);

/** The window of a filterMap: {mode, start, end, days}. */
export function windowOf(filterMap, now = NOW) {
    const last = lastDay(now);
    const t = filterMap.dateType;
    if (t === -1) { const today = todayInShanghai(now); return { mode: 'now', start: today, end: today, days: 1 }; }
    if (t === 0) return { mode: 'custom', start: filterMap.startDate, end: filterMap.endDate };
    if (t === 4) return { mode: 'week', start: filterMap.date, end: addDays(filterMap.date, 6) };
    if (t === 5) return { mode: 'month', start: filterMap.date, end: monthEnd(filterMap.date) };
    const days = { 1: 1, 2: 7, 3: 30 }[t];
    if (!days) throw new Error(`the simulated platform has no dateType ${t}`);
    return { mode: t === 1 ? 'recent_1' : t === 2 ? 'recent_7' : 'recent_30', start: addDays(last, -(days - 1)), end: last, days };
}
const len = (w) => dayList(w.start, w.end).length;
const previous = (w) => { const n = len(w); const end = addDays(w.start, -1); return { start: addDays(end, -(n - 1)), end }; };

/** The metric's kind for making up a number (the simulator asks the page-code reference, like the commands do). */
const kindOf = (m, isText) => columnInfo(m, 'metric', { text: isText }).kind;
const NULLISH = (key) => key.startsWith('note') || key.startsWith('shoppingNote') || key.startsWith('goodsNote');       // "a channel with no data at all": null, where card* is 0
const ZEROISH = (key) => key.startsWith('live') || key.startsWith('storeLive');                                          // "a real zero"

function windowValue(block, key, w, rolling, kind) {
    const sum = dayList(w.start, w.end).reduce((a, d) => a + dayValue(block, key, d), 0);
    const v = rolling && DISTINCT.has(key) ? Math.floor(sum * 0.9) : sum;
    return kind === 'ratio' ? round4((v % 97) / 100) : v;
}

function summaryCell(block, m, filterMap, cfg, now) {
    const key = m.key;
    const w = windowOf(filterMap, now);
    const rolling = w.mode.startsWith('recent');
    const kind = kindOf(m, false);
    const ex = m.extendMetrics?.includes('ex') ? { ex: null } : {};                                       // the "ex" figure: null in every answer seen
    if (NULLISH(key)) return { value: null, ...(m.extendMetrics?.includes('ratio') ? { ratio: null } : {}), ...(m.extendMetrics?.includes('lastData') ? { lastData: null } : {}), ...(m.extendMetrics?.includes('proportion') ? { proportion: null } : {}), ...ex };
    if (ZEROISH(key)) return { value: 0, ...(m.extendMetrics?.includes('ratio') ? { ratio: -1 } : {}), ...(m.extendMetrics?.includes('lastData') ? { lastData: 1 } : {}), ...(m.extendMetrics?.includes('proportion') ? { proportion: 0 } : {}), ...ex };
    const cur = windowValue(block, key, w, rolling, kind);
    const cell = { value: cur, ...ex };
    const declared = new Set(m.extendMetrics ?? []);
    const prevWindow = w.mode === 'week' || w.mode === 'month' ? null : previous(w);
    const prev = prevWindow ? windowValue(block, key, prevWindow, rolling, kind) : null;
    if (declared.has('proportion')) cell.proportion = 1;
    if (declared.has('lastData')) cell.lastData = prev;
    if (declared.has('ratio')) {
        cell.ratio = prev ? round4(cur / prev - 1) : null;
        if (cfg.badRatio && cfg.badRatio[0] === block && cfg.badRatio[1] === key) cell.ratio = 7.7777;
    }
    return cell;
}

const plainValue = (block, m, isText, index) => {
    const kind = kindOf(m, isText);
    if (isText) return `${m.key}-${index + 1}`;
    if (NULLISH(m.key)) return null;
    const base = 1 + (hash(`${block}|${m.key}|${index}`) % 50);
    return kind === 'ratio' ? round4(base / 100) : base;
};

const dayStat = (stat) => (/^\d{8}$/.test(String(stat)) ? Number(stat) : null);

/** The rows of a list block, before paging: `n` rows of made-up cells (or `cfg.tableRows[block]`), identity columns text, nested columns a small profile array, declared comparison figures present. */
/** Row column → the filter keys whose value it echoes (the first one present and not empty). */
export const ECHO = Object.freeze({
    newCarrierNameGroup: ['newCarrierNameGroup'], refundAfterSaleType: ['refundAfterSaleType'], accountManageType: ['accountManageType', 'sellerManageType'], sellerManageType: ['sellerManageType'],
    anchorId: ['anchorId'], contractChannel: ['contractChannel'], firstCategoryName: ['firstCategoryName'], secondCategoryName: ['secondCategoryName'],
});
/** The value a row's column echoes from the filter, or undefined: nothing asked (an empty search, all anchors) leaves the rows their own values. */
function echoed(column, filterMap, cfg) {
    if (cfg.noEcho || !filterMap) return undefined;
    for (const k of ECHO[column] ?? []) {
        const v = filterMap[k];
        if (v === undefined || v === '' || (column === 'anchorId' && v === 'all')) continue;
        return v;
    }
    return undefined;
}

function tableRows(block, meta, cfg, stat, filterMap = null) {
    const n = cfg.tableRows?.[block] ?? 3;
    const nested = new Set(meta.nested);
    const text = new Set(meta.text);
    const figures = (m, cell) => {
        const declared = new Set(m.extendMetrics ?? []);
        const ex = declared.has('ex') ? { ex: null } : {};
        if (cell.value === null) return { value: null, ...(declared.has('ratio') ? { ratio: null } : {}), ...(declared.has('lastData') ? { lastData: null } : {}), ...(declared.has('proportion') ? { proportion: null } : {}), ...ex };
        return { value: cell.value, ...(declared.has('ratio') ? { ratio: 0.5 } : {}), ...(declared.has('lastData') ? { lastData: 2 } : {}), ...(declared.has('proportion') ? { proportion: 1 } : {}), ...ex };
    };
    return Array.from({ length: n }, (_, i) => {
        const row = {};
        const profile = () => [{ nickName: `NICK-${i + 1}`, fansNum: 10 + i, userAvatar: 'https://example.invalid/a.png', userId: `U-${i + 1}`, itemName: `ITEM-${i + 1}`, itemId: `I-${i + 1}` }];
        for (const d of meta.dimensions) {
            row[d.key] = figures(d, { value: nested.has(d.key) ? profile() : d.key === 'dtm' && !text.has('dtm') ? dayStat(stat) : echoed(d.key, filterMap, cfg) ?? `${d.key}-${i + 1}` });
        }
        for (const m of meta.metrics) {
            const echo = echoed(m.key, filterMap, cfg);
            row[m.key] = nested.has(m.key) ? { value: profile() } : echo !== undefined ? { value: echo } : figures(m, { value: plainValue(block, m, text.has(m.key), i) });
        }
        return row;
    });
}

function paged(rows, el, cfg) {
    let out = rows;
    const order = el.orderBy?.[0];
    if (order) {
        const desc = (order.orderBy ?? order.sort) !== 'asc';
        const val = (r) => (r[order.field] && typeof r[order.field].value === 'number' ? r[order.field].value : 0);
        const factor = (desc ? -1 : 1) * (cfg.unsorted ? -1 : 1);                       // cfg.unsorted: the platform sorted the other way round
        out = [...rows].sort((a, b) => factor * (val(a) - val(b)));
    }
    if (el.size === undefined || cfg.ignoreSize) return out;
    const page = cfg.repeatPage ? 1 : el.filterMap?.pageNo ?? el.page ?? 1;          // a page that repeats its paging in the filter is paged by it (the two must agree: see gateway)
    const shift = page > 1 ? (cfg.overlap ?? 0) : 0;                                 // cfg.overlap: tied rows reshuffled between requests — a later page starts that many rows early
    const slice = out.slice((page - 1) * el.size - shift, page * el.size - shift);
    return cfg.unsortedPages?.includes(page) ? slice.reverse() : slice;                 // cfg.unsortedPages: those pages come back out of order, the others in order
}

/** One block of an answer for one element of the request. */
export function makeBlock(el, cfg = {}, now = NOW) {
    const key = el.blockKey;
    const meta = META[key];
    if (!meta) throw new Error(`the simulated platform has no schema for ${key}`);
    const type = cfg.blockType?.[key] ?? meta.blockType;
    const w = windowOf(el.filterMap, now);
    const last = lastDay(now);
    const compact = (d) => d.replace(/-/g, '');
    let stat;
    if (meta.blockType === 'time_line' && w.mode === 'month') stat = compact(addDays(`${todayInShanghai(now).slice(0, 7)}-01`, -1));
    else if (meta.blockType === 'time_line') stat = compact(w.end);
    else stat = compact(w.mode === 'week' || w.mode === 'month' ? (w.end > last ? last : w.end) : w.end);
    if (w.mode === 'now') stat = NOW_TIME;
    else if (EXTRA_WINDOW.has(key)) stat = '';
    if (cfg.statistics && cfg.statistics[key] !== undefined) stat = cfg.statistics[key];
    const block = { blockKey: key, blockName: meta.blockName, blockType: type, count: 0, data: [], meta: { dimensions: meta.dimensions.map((c) => ({ ...c })), metrics: meta.metrics.map((c) => ({ ...c })) }, statisticsDate: stat };
    if (EXTRA_WINDOW.has(key) && !cfg.noExtra?.includes(key)) block.extra = { startDateDtm: w.start, endDateDtm: w.end, ...(cfg.extraWindow?.[key] ?? {}) };
    const text = new Set(meta.text);
    if (meta.blockType === 'single_data') {
        const row = {};
        for (const d of meta.dimensions) row[d.key] = { value: d.key === 'dtm' ? dayStat(stat) : text.has(d.key) ? '全部' : null };
        for (const m of meta.metrics) row[m.key] = m.key === 'dtm' ? { value: dayStat(stat) } : text.has(m.key) ? { value: `${m.key}-text` } : summaryCell(key, m, el.filterMap, cfg, now);
        const oneDay = w.mode === 'custom' && w.start === w.end ? w.start : null;
        if (oneDay && cfg.zeroSummaryDays?.includes(oneDay)) for (const m of meta.metrics) if (!text.has(m.key)) row[m.key] = { value: 0, ...(m.extendMetrics?.includes('ratio') ? { ratio: null } : {}), ...(m.extendMetrics?.includes('lastData') ? { lastData: 0 } : {}), ...(m.extendMetrics?.includes('proportion') ? { proportion: null } : {}) };   // a day with rows and no sales: measured zeros
        if (cfg.noRows || (oneDay && cfg.noRowsDays?.includes(oneDay))) for (const m of meta.metrics) if (!text.has(m.key)) row[m.key] = { value: null, ...(m.extendMetrics?.includes('ratio') ? { ratio: null } : {}), ...(m.extendMetrics?.includes('lastData') ? { lastData: null } : {}), ...(m.extendMetrics?.includes('proportion') ? { proportion: null } : {}) };   // a window with no rows at all: every figure missing
        block.data = [row];
    } else if (meta.blockType === 'time_line') {
        const days = w.mode === 'month' ? Array.from({ length: 12 }, (_, i) => monthsBefore(todayInShanghai(now).slice(0, 7), 12 - i)) : w.mode === 'recent_1' ? dayList(addDays(w.end, -6), w.end) : dayList(w.start, w.end);
        const shown = cfg.trendDays !== undefined ? days.slice(0, cfg.trendDays) : days;
        block.data = shown.map((d) => {
            const row = {};
            for (const dim of meta.dimensions) row[dim.key] = { value: dim.key === 'dtm' ? d : text.has(dim.key) ? '笔记' : null };
            for (const m of meta.metrics) {
                if (m.key === 'dtm') { row.dtm = { value: d }; continue; }                // a trend whose day is a metric column (the note trends): the day as text
                const future = w.mode === 'week' && d > last;
                const filled = cfg.zeroDays?.includes(d);                         // a day the platform has no rows for: the trend fills it with 0
                row[m.key] = { value: future || filled ? 0 : NULLISH(m.key) ? null : (kindOf(m, false) === 'ratio' ? round4((dayValue(key, m.key, d) % 97) / 100) : dayValue(key, m.key, d)) };
                for (const f of m.extendMetrics ?? []) row[m.key][f] = null;            // a trend metric that declares a figure carries it (seller2TabDataTrend: ratio on every metric cell)
            }
            return row;
        });
    } else if (key === 'sellerCarrierChannelDetailListV2') {
        // a tree paged by its LEAF rows: packages with 1–3 SKU lines each
        const packages = Array.from({ length: cfg.tableRows?.[key] ?? 4 }, (_, i) => ({ i, leaves: 1 + (i % 3) }));
        const leaves = packages.flatMap((p) => Array.from({ length: p.leaves }, (_, j) => ({ p: p.i, j })));
        const page = el.page ?? 1;
        const slice = cfg.ignoreSize ? leaves : leaves.slice((page - 1) * el.size, page * el.size);
        const byPackage = new Map();
        for (const l of slice) { const arr = byPackage.get(l.p) ?? []; arr.push(l); byPackage.set(l.p, arr); }
        block.count = leaves.length + (cfg.countOff ?? 0);
        const cell = (m, p, j) => ({ value: text.has(m.key) || meta.dimensions.some((d) => d.key === m.key) ? `${m.key}-${p + 1}-${j}` : 1 + ((hash(`${key}${m.key}${p}${j}`)) % 9) });
        block.data = [...byPackage.entries()].map(([p, ls]) => {
            const row = {};
            for (const c of [...meta.dimensions, ...meta.metrics]) row[c.key] = { value: c.key === 'buyerID' ? `BUYER-${p + 1}` : c.key === 'packageId' ? `PKG-${p + 1}` : text.has(c.key) ? `${c.key}-${p + 1}` : null };
            row.children = { value: ls.map((l) => { const child = {}; for (const c of [...meta.dimensions, ...meta.metrics]) child[c.key] = cell(c, p, l.j); child.packageId = { value: `PKG-${p + 1}` }; return child; }) };
            return row;
        });
    } else if (key === 'service_radar') {
        // four rows, one per service measure, in the page's order; count 0 beside them (the merged block's count is not its row count)
        block.count = 0;
        block.data = RADAR_NAMES.map((name, i) => ({
            name: { value: cfg.radarName?.[i] ?? name }, data: { value: 10 + i }, max: { value: 5 + i }, avgCategory: { value: 12 + i }, position: { value: round4(0.2 * (i + 1)) },
            rankBeyond: { value: round4(0.1 * (i + 2)) }, rankNum: { value: 3 + i },
        }));
    } else if (key === 'sellerRefundCategoryDataListV2') {
        const rows = tableRows(key, meta, { ...cfg, tableRows: { [key]: 1 } }, stat);
        for (const r of rows) r.children = { value: [tableRows(key, meta, { tableRows: { [key]: 1 } }, stat)[0]] };
        block.count = 1 + (cfg.countOff ?? 0);
        block.data = rows;
    } else {
        const all = tableRows(key, meta, cfg, stat, el.filterMap);
        if (meta.blockType === 'tree_table') for (const r of all) r.children = { value: [tableRows(key, meta, { tableRows: { [key]: 1 } }, stat)[0]] };      // a tree: one child row under each top row
        block.count = all.length + (cfg.countOff ?? 0);
        block.data = paged(all, el, cfg);
    }
    if (cfg.patchRows?.[key]) block.data.forEach((row, i) => cfg.patchRows[key](row, i));                    // a test's own change to the rows of one block
    if (cfg.dropColumn && cfg.dropColumn[0] === key) for (const row of block.data) delete row[cfg.dropColumn[1]];
    if (cfg.extraColumn && cfg.extraColumn[0] === key) for (const row of block.data) row[cfg.extraColumn[1]] = { value: 'UNDECLARED-VALUE-ZZZ' };      // a column the meta does not declare
    if (cfg.bareCells && cfg.bareCells === key) for (const row of block.data) for (const c of Object.keys(row)) row[c] = row[c].value;
    return block;
}

/** The whole platform: a handler for `harness()`; `cfg` switches the misbehaviours. */
export function gateway(cfg = {}) {
    const now = cfg.now ?? NOW;
    const reads = new Map();                                                          // cfg.unstable: [block, key] — that figure changes from one read of a request to the next
    return (r) => {
        if (r.method === 'POST' && r.path === 'butterfly/data') {
            if (cfg.error) return { __status: cfg.error.status ?? 500, ...(cfg.error.body ?? { code: -1, success: false, msg: 'boom' }) };
            const els = r.body?.requestBody?.blockElements;
            if (!Array.isArray(els) || els.length === 0) return { code: -1, success: false, msg: 'no blockElements' };
            const type = new URLSearchParams(r.search).get('type');
            if (type !== els[0].blockKey) return { code: -1, success: false, msg: `query type ${type} is not the first block key ${els[0].blockKey}` };
            const conditions = r.body?.requestBody?.conditions;
            if (conditions) {
                // the aggregate form: answered as ONE block, the one the conditions name (no type in the body)
                if (r.body.type !== undefined) return { code: -1, success: false, msg: 'the aggregate form carries no type in the body' };
                const merged = makeBlock({ blockKey: conditions.blockKey, filterMap: els[0].filterMap }, cfg, now);
                return { code: 0, success: true, msg: '成功', data: [merged] };
            }
            if (els.length > 1 && r.body.type !== els[0].blockKey) return { code: -1, success: false, msg: 'the multi-block form carries type in the body' };
            for (const el of els) {
                if (el.filterMap?.pageNo !== undefined && (el.filterMap.pageNo !== el.page || el.filterMap.pageSize !== el.size)) return { code: -1, success: false, msg: `the page in the filter (${el.filterMap.pageNo}/${el.filterMap.pageSize}) is not the page asked (${el.page}/${el.size})` };
            }
            const blocks = [];
            for (const el of els) {
                if (cfg.omit?.includes(el.blockKey)) continue;
                const b = makeBlock(el, cfg, now);
                if (cfg.unstable && cfg.unstable[0] === el.blockKey) {
                    const seen = JSON.stringify(el.filterMap);
                    const n = (reads.get(seen) ?? 0) + 1;
                    reads.set(seen, n);
                    const cell = b.data[0]?.[cfg.unstable[1]];
                    if (cell && typeof cell.value === 'number' && n > 1) cell.value += n;
                }
                blocks.push(b);
                if (cfg.dup?.includes(el.blockKey)) blocks.push(b);
            }
            return { code: 0, success: true, msg: '成功', data: blocks };
        }
        const endpoint = endpointAnswer(r, cfg, now);
        if (endpoint) return endpoint;
        if (cfg.other) return cfg.other(r);
        throw new Error(`unexpected request ${r.method} ${r.path}`);
    };
}

// ── the pages' own endpoints ──

/** The 服务雷达 rows the platform answers, in the page's order. */
export const RADAR_NAMES = ['支付-发货时长', '平均退款成功时长', '商品评价平均分', '三分钟回复率'];

/** The 实时数据 answer: 33 figures today so far (`current`) and for yesterday's whole day (`compared`), as text; `cfg.realtimeCardDrop` leaves a card's figure out. */
const REALTIME_KEYS33 = ['seller_real_income_amt', 'note_seller_real_income_amt', 'live_seller_real_income_amt', 'card_seller_real_income_amt', 'deal_order_cnt', 'deal_user_num', 'card_click_user_num',
    'payRefundAmt', 'refund_amt', 'card_click_cnt', 'ark_purchase_order_gmv_1d', 'ecm_cost', 'shopVisitUserNum', 'payRefundPkgCntAfterShipOnly', 'shopVisitNum', 'uprPv', 'deal_goods_cnt',
    'payRefundAmtBeforeShipOnly', 'pct', 'payRefundAmtAfterShipOnly', 'cpsPayGmv', 'payRefundPkgCntWithReturn', 'payNetAmt', 'add_cart_user_num', 'upr', 'payRefundRate',
    'payRefundRateBeforeShip', 'payRefundPkgCntBeforeShipOnly', 'payRefundPkgCnt', 'payRefundRateAfterShip', 'payRefundAmtWithReturn', 'add_cart_goods_num', 'refundAmtV2'];
const hourly = (k, h) => 1 + (hash(`hour|${k}|${h}`) % 5);                                          // one hour's figure
const cumulative = (k, upTo) => Array.from({ length: upTo + 1 }, (_, h) => hourly(k, h)).reduce((a, b) => a + b, 0);
function realtimeOverviewAnswer(cfg) {
    const hourNow = Number(NOW_TIME.slice(0, 2));
    const current = {};
    const compared = {};
    for (const k of REALTIME_KEYS33) { current[k] = String(cumulative(k, hourNow)); compared[k] = String(cumulative(`y${k}`, 23)); }       // today so far; yesterday's whole day
    if (cfg.realtimeCardDrop) delete current[cfg.realtimeCardDrop];
    if (cfg.realtimeNull) current[cfg.realtimeNull] = null;
    return { code: 0, success: true, msg: '成功', data: { current, compared, statisticsDate: NOW_TIME } };
}
function realtimeTrendAnswer(q, cfg) {
    const hourNow = Number(NOW_TIME.slice(0, 2));
    const keys = REALTIME_KEYS33.filter((k) => !['ark_purchase_order_gmv_1d', 'ecm_cost', 'shopVisitUserNum', 'shopVisitNum'].includes(k));
    const cumulativeChart = q.get('chartType') === '2';
    const at = (k, h) => (cumulativeChart ? cumulative(k, h) : hourly(k, h));
    const current = Array.from({ length: 24 }, (_, h) => {
        const dtm = String(h).padStart(2, '0');
        if (h > hourNow) return { dtm };                                                                   // an hour that has not happened: the hour alone
        return { dtm, ...Object.fromEntries(keys.map((k) => [k, String(at(k, h))])) };
    });
    const compared = Array.from({ length: 24 }, (_, h) => ({ dtm: String(h).padStart(2, '0'), ...Object.fromEntries(keys.map((k) => [k, String(at(`y${k}`, h))])) }));
    if (cfg.trendFall) compared[20].seller_real_income_amt = '0';                                       // a running total that falls
    if (cfg.hourGap) current[Number(cfg.hourGap)] = { dtm: cfg.hourGap };                              // an hour that has happened, without figures
    if (cfg.hoursShort) compared.pop();                                                                   // a day of 23 hours
    if (cfg.trendDropKey) for (const row of [...current, ...compared]) delete row[cfg.trendDropKey];
    if (cfg.yesterdayOff) compared[23].seller_real_income_amt = '1';
    return { code: 0, success: true, msg: '成功', data: { current, compared, statisticsDate: NOW_TIME } };
}

/** The 实时商品 columns (the page's 21) and the figures the answer carries besides. */
const REALTIME_KEYS = ['payGmv', 'payUserNum', 'payGoodsCnt', 'payPkgNum', 'pct', 'goodsUv', 'goodsPv', 'cartUserNum', 'cartGoodsCnt', 'wishlistUserNum', 'upr', 'uprPv', 'payRefundAmt',
    'payRefundRate', 'payRefundPkgCnt', 'payRefundRateBeforeShip', 'payRefundRateAfterShip', 'payNetAmt', 'refundPayGmv', 'refundUserNum', 'refundPkgNum', 'refundAmt', 'refundOrderCnt', 'refundRate', 'uv', 'pv'];
const RATE = /Rate|upr/;

/** The 实时商品 items: `cfg.realtimeCount` (12) items, figures as text ("12", "0.25"), `cfg.realtimeMissing` keys answered "null", `cfg.realtimeBad` keys answered "N/A". */
function realtimeAnswer(q, cfg) {
    const n = cfg.realtimeCount ?? 12;
    let items = Array.from({ length: n }, (_, i) => {
        const data = { id: `ITEM${i + 1}`, inventory: String(100 + i) };
        for (const k of REALTIME_KEYS) {
            const v = 1 + (hash(`rt|${k}|${i}`) % 40);
            data[k] = cfg.realtimeMissing?.includes(k) ? 'null' : cfg.realtimeBad?.includes(k) ? 'N/A' : RATE.test(k) ? (v / 100).toFixed(2) : String(v);
        }
        if (cfg.realtimeDrop) delete data[cfg.realtimeDrop];
        if (cfg.realtimeIdOff && i === 0) data.id = 'ANOTHER-ITEM';                       // the figures of one item under another's id
        if (cfg.realtimeInventoryOff && i === 0) data.inventory = '999999';
        return { itemInfo: { firstSkuId: `SKU${i + 1}`, inventory: 100 + i, buyable: i % 2 === 0, itemId: `ITEM${i + 1}`, image: 'https://example.invalid/i.png', spuId: `SPU${i + 1}`, firstCategoryName: '女装', secondCategoryName: '上衣', name: `ITEM-NAME-${i + 1}` }, data };
    });
    const search = q.get('filterValue');
    if (search) items = items.filter((it) => it.itemInfo.itemId === search || it.itemInfo.name.includes(search));      // an id matches whole, a name in part
    if (q.get('orderField')) {
        const f = q.get('orderField');
        const dir = q.get('sortType') === 'asc' ? 1 : -1;
        items = [...items].sort((a, b) => dir * (Number(a.data[f]) - Number(b.data[f])) * (cfg.unsorted ? -1 : 1));
    }
    const page = Number(q.get('pageNo'));
    const size = Number(q.get('pageSize'));
    return { code: 0, success: true, msg: '成功', data: { response: { success: cfg.innerFail ? false : true }, items: cfg.ignoreSize ? items : items.slice((page - 1) * size, page * size), count: items.length, statisticsDate: cfg.realtimeTime ?? NOW_TIME } };
}

/** The 店铺主页 funnel and entrance cards for the window of the body; `cfg.cardNull` keys answer current "null". */
function homepageAnswer(path, body, cfg, now) {
    const w = windowOf(body, now);
    const stat = (cfg.homepageStat ?? w.end).replace(/-/g, '');
    const card = (key, name, current, rate, advice) => ({ key, name, current: cfg.cardNull?.includes(key) ? 'null' : current, increaseRate: rate, ...(advice ? { managementRecommendationList: advice } : {}) });
    const advice = [{ title: '平台建议标题', subTitle: '平台建议说明', pic: 'https://example.invalid/p.png', action: 'https://example.invalid/go', entrance: 'X', bizType: 'B', diagnosisDetailType: 'D' }];
    const cards = path.endsWith('page/flow')
        ? { visitUserNum: card('visitUserNum', '店铺页访问人数', '40', '0.5', advice), goodsClickUserNum: card('goodsClickUserNum', '商品点击人数', '20', 'null'), directPayUserNum: card('directPayUserNum', '店铺页支付人数', '4', 'null', advice),
            pvClickRate: card('pvClickRate', '点击率', '0.50000000', '0.10000000'), clickPayRate: card('clickPayRate', '支付转化率', '0.20', 'null'), pcPayRate: card('pcPayRate', '整体转化率', '0.10000000', 'null') }
        : { personalPageGmv: card('personalPageGmv', '他人页', 'null', 'null', advice), orderPageGmv: card('orderPageGmv', '订单列表页', 'null', 'null'), extraPageGmv: card('extraPageGmv', '其他页面', '123.5', 'null', advice) };
    return { code: 0, success: true, msg: '成功', data: { ...cards, statisticsDate: stat, response: { success: cfg.innerFail ? false : true } } };
}

/** The answer of a page's own endpoint, or null when the request is not one. */
export function endpointAnswer(r, cfg = {}, now = NOW) {
    if (r.method === 'GET' && r.path === 'business_data/realtime_item_v2') return realtimeAnswer(new URLSearchParams(r.search), cfg);
    if (r.method === 'GET' && r.path === 'business_data/realtime_overview_v2') return realtimeOverviewAnswer(cfg);
    if (r.method === 'GET' && r.path === 'business_data/item/catagory') {
        return { code: 0, success: true, msg: '成功', data: { response: { success: true }, catagorys: cfg.categories ?? { '女装/女士精品': ['T恤', '裙装'], '服饰配件/皮带/帽子/围巾': ['帽子'] } } };
    }
    if (r.method === 'GET' && r.path === 'business_data/realtime_trend_v2') return realtimeTrendAnswer(new URLSearchParams(r.search), cfg);
    if (r.method === 'POST' && (r.path === 'business_data/seller/core/page/flow' || r.path === 'business_data/seller/page/source/advice')) return homepageAnswer(r.path, r.body, cfg, now);
    if (r.method === 'POST' && r.path === 'business/data/live/tops/filter') {
        return { code: 0, success: true, msg: '成功', data: { response: { success: true }, category: [{ id: 'C1', name: '女装', childCategory: [{ id: 'C11', name: '上衣' }, { id: 'C12', name: '裙装' }] }, { id: 'C2', name: '男装', childCategory: [{ id: 'C21', name: '外套' }] }] } };
    }
    if (r.method === 'POST' && r.path === 'business/data/top/live/data/search') {
        const rows = Array.from({ length: cfg.rankTotal ?? 0 }, (_, i) => ({ liveId: `L${i + 1}`, liveName: `OTHER-SHOP-LIVE-${i + 1}`, topDataMetrics: [{ metricKey: 'gmv', metricValue: '1w+' }] }));
        const page = r.body.page;
        const size = r.body.size;
        return { code: 0, success: true, msg: '成功', data: { response: { success: true }, topDatatList: rows.slice((page - 1) * size, page * size), total: rows.length } };
    }
    if (r.method === 'POST' && r.path === 'business/data/top/live/self/data') {
        return { code: 0, success: true, msg: '成功', data: { response: { success: true }, ...(cfg.rankSelf ? { selfData: { liveName: 'OWN-LIVE', rank: 3 } } : {}) } };
    }
    return null;
}

/** A harness like the other command tests': ctx with an HttpTransport whose network is `handler`; `seen` records every request (method, path, search, body, rawBody, headers). */
export function harness(handler, { now = NOW } = {}) {
    const seen = [];
    const notes = [];
    const ctx = {
        env: {},
        note: (m) => notes.push(m),
        now: () => now,
        transportFactory: () => new HttpTransport({
            session: SESSION, note: () => {},
            send: async (r) => {
                const u = new URL(r.url);
                const entry = { method: r.method, path: u.pathname.replace('/api/edith/', ''), search: u.search, rawBody: r.body ?? null, body: r.body ? JSON.parse(r.body) : null, headers: r.headers };
                seen.push(entry);
                const answer = handler(entry);
                return { statusCode: answer.__status ?? 200, headers: {}, body: JSON.stringify(answer) };
            },
        }),
    };
    return { ctx, seen, notes };
}
