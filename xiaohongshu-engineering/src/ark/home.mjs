// 首页 (home), read only: /app-system/home, the frontend `systemark` (XYS). Pure: the requests the page sends (captured 2026-10-09) and a strict reading of each answer. What the page
// shows and what the platform does that a caller must know (probed with the guarded `xhs probe`, docs/VALIDATION.md §三十二):
//
//   * 关键数据 asks one of two endpoints by the date switch: 实时 → POST key_metric_realtime {date_type: -1}; 近1/7/30日 → POST key_metric {date_type: 1 | 2 | 3} (the page's code spells the
//     key dateType: its client turns camelCase into snake_case, which is what goes on the wire). The realtime answer carries the cards (text numbers) and two hourly series, `current` (today)
//     and `compared` (yesterday): both CUMULATIVE over the day, 24 rows "00".."23"; hours not reached yet are a row with a dtm and nothing else. The period answer carries the cards, the
//     statistics date (count_time, YYYYMMDD: yesterday) and a 30-day series of daily 支付金额 whatever the period — the card of 近N日 is the sum of the last N days of that series;
//   * a card value is a text: "128.50"; "-" is what the page turns into "***" and "暂无权限查看，请找管理员添加权限" (a sub-account without the right — never a zero); "null" is the platform's
//     textual null; a card with no value at all (商品平均评价 on a day with no review) has none — missing, not 0;
//   * 待办 (GET todolist?end_type=pc) is a list of cards whose count is only in the title ("待发货：N", a full-width colon: the page splits on it); a card may have no count at all;
//   * 经营建议 (POST query_management_advice, no body) is two lists the page concatenates (diagnosis first); an item for the whole shop carries the seller id as its biz_id;
//   * 消息中心 (POST latest_group_mgs {channel: 1}) is the latest message of each group; the page counts a message as unread when its status is 0.
//
// Never sent: reading a message (open/message/msg/read, msgs/read: marks it read), the platform-activity and new-sail-plan cards' actions, anything the cards link to. Never returned: the cards'
// app deep links and icons, the advice items' images, a shop-level biz_id (it is the seller id) and the same id wherever it appears in a link.

import { XhsError } from '../errors.mjs';
import { addDays } from '../dates.mjs';

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export const HOME_APP = 'systemark';
export const PATHS = Object.freeze({
    realtime: '/edith/api/seller/home/key_metric_realtime',
    period: '/edith/api/seller/home/key_metric',
    todos: '/edith/api/seller/todolist',
    advice: '/api/edith/seller/query_management_advice',
    groups: '/api/edith/open/message/latest_group_mgs',
    unread: '/api/edith/open/message/v2/unread-count',
});
/** The date switch of 关键数据: the page's options (Now, Recent_1, Recent_7, Recent_30) and the dateType each sends (the shared enum: now -1, oneDay 1, sevenDay 2, thirtyDay 3). */
export const PERIODS = Object.freeze({
    now: Object.freeze({ dateType: -1, days: null, label: '实时' }),
    1: Object.freeze({ dateType: 1, days: 1, label: '近1日' }),
    7: Object.freeze({ dateType: 2, days: 7, label: '近7日' }),
    30: Object.freeze({ dateType: 3, days: 30, label: '近30日' }),
});
export const PERIOD_NAMES = Object.freeze(['now', '1', '7', '30']);
export const TREND_DAYS = 30;

export const metricPath = (period) => (period === 'now' ? PATHS.realtime : PATHS.period);
export const metricBody = (period) => ({ date_type: PERIODS[period].dateType });
export const TODO_QUERY = Object.freeze({ end_type: 'pc' });
export const GROUPS_BODY = Object.freeze({ channel: 1 });

// ── the cards ──

const DEF = Object.freeze({
    pay_gmv: '统计时间（订单支付时间）内，支付订单的总金额，包括买家实付金额和平台优惠，未剔除成功退款金额。预售阶段，在付清尾款当日，将定金和尾款一同计入支付金额',
    pay_pkg_cnt: '统计时间（订单支付时间）内，支付订单的总数，同一位买家多次支付，记为多个支付订单，未剔除成功退款订单。预售阶段，在付清尾款当日，才计入支付订单数',
    channel_new_goods_pv: '统计时间内，点击店铺商品的总次数（同一位用户多次点击，记为多次访问）',
    refund_num_by_time: '订单支付成功时间在所选统计时间范围内，且截止昨晚24:00前已退款成功的订单产生的退款商品金额总和；说明：（1）该指标每日更新到前一日24:00，最长追踪90天（期间会持续刷新）；（2）用户10/1支付，10/2申请退款，10/5退款成功，数据计入10/1；（3）只要订单支付成功，未发货、已发货的退款（已发货仅退款、退货退款）均包含在内；（4）仅统计商品实退金额部分，未包含运费、平台优惠的退款（5）仅包含走售后系统且退款成功的订单，不包含线下退款（如小额打款 等）',
    pay_buyer_cnt: '统计时间（订单支付时间）内，支付订单的去重买家人数，同一位买家，多次支付，记为一位支付买家，未剔除成功退款买家。预售阶段，在付清尾款当日，才计入支付买家',
    good_avg_score: '统计时间内，商品评价总分 / 有评分的商品评价次数',
    account_balance: '已结算收入-冻结金额-提现中金额',
    shop_page_pv: '统计时间内，店铺主页的访问总次数（同一位用户多次访问，记为多次）',
    cps_pay_gmv: '统计时间内（订单支付时间），店铺商品通过买手带货方式产生的支付金额，包括买家实付金额和平台优惠，未剔除成功退款金额。预售阶段，在付清尾款当日，将定金和尾款一同计入支付金额',
    ecm_cost: '店铺粒度（包含主子账号）的全部电商广告消费金额',
    ark_purchase_order_gmv1d: '用户点击广告内容后的24小时内，对店铺商品的支付金额，按照店铺粒度（包含主子账号）汇总。因广告有24小时的归因窗口期，所以会存在第二日实际产生的支付金额被统计在前一日的广告支付金额中的情况，例如您的广告在1月1日被用户点击，用户在1月2日（24小时内）发生了实际支付行为，1月2日的支付金额会披露在1月1日的广告支付金额中',
});

const PAGE = 'page code';
const NAME = 'name (inferred)';
/**
 * Every field the answers carry, by the answer's own field name. `shown` says in which date switch the page prints it (now / period; of the two ad cards the page prints one, 广告消耗 when
 * the answer says hidden, 广告支付金额 otherwise); the label, the definition (the page's tooltip) and the
 * place the card opens (`opens`, a path of the 千帆 site; for four cards the data centre metric it stands for) come from the page's code (systemark index chunk, component DataOverview).
 * `unit` is what a number of the field is counted in; `unitSource` says where that comes from: the page types a card money or count (its code), the definition says what is counted, and a
 * field the page does not print has nothing but its name to go by — marked inferred, not a unit this tool will vouch for.
 */
export const METRICS = Object.freeze({
    pay_gmv: { label: '支付金额', shown: ['now', 'period'], unit: 'yuan', unitSource: `${PAGE} (money)`, definition: DEF.pay_gmv, dataCenter: { now: 'seller_real_income_amt', period: 'payGmv' }, opens: '/app-datacenter/overview' },
    pay_pkg_cnt: { label: '支付订单数', shown: ['now', 'period'], unit: 'orders', unitSource: `${PAGE} (count) + definition`, definition: DEF.pay_pkg_cnt, dataCenter: { now: 'deal_order_cnt', period: 'payPkgCnt' }, opens: '/app-datacenter/overview' },
    channel_new_goods_pv: { label: '商品访问量', shown: ['now', 'period'], unit: 'visits', unitSource: `${PAGE} (count) + definition`, definition: DEF.channel_new_goods_pv, dataCenter: { now: 'goodsPv', period: 'goodsPv' }, opens: '/app-datacenter/good-data' },
    refund_num_by_time: { label: '退款金额', shown: ['now', 'period'], unit: 'yuan', unitSource: `${PAGE} (money)`, definition: DEF.refund_num_by_time, dataCenter: { now: 'payRefundAmt', period: 'payRefundAmt' }, opens: '/app-datacenter/overview' },
    pay_buyer_cnt: { label: '支付买家数', shown: ['now'], unit: 'people', unitSource: `${PAGE} (count) + definition`, definition: DEF.pay_buyer_cnt, dataCenter: { now: 'deal_user_num' }, opens: '/app-datacenter/overview' },
    good_avg_score: { label: '商品平均评价', shown: ['period'], unit: 'score', unitSource: `definition (total score / reviews with a score)`, definition: DEF.good_avg_score, opens: null },
    account_balance: { label: '可提现余额', shown: ['now', 'period'], unit: 'yuan', unitSource: `${PAGE} (money) + definition`, definition: DEF.account_balance, opens: '/app-merchant/third-settle/account' },
    shop_page_pv: { label: '店铺页访问量', shown: ['now', 'period'], unit: 'visits', unitSource: `${PAGE} (count) + definition`, definition: DEF.shop_page_pv, opens: '/app-datacenter/homepage' },
    cps_pay_gmv: { label: '买手支付金额', shown: ['now', 'period'], unit: 'yuan', unitSource: `${PAGE} (money)`, definition: DEF.cps_pay_gmv, opens: '/app-datacenter/business-cps' },
    ecm_cost: { label: '广告消耗', shown: ['now', 'period'], unit: 'yuan', unitSource: `${PAGE} (money in the period branch, count in the realtime branch — the page disagrees with itself)`, definition: DEF.ecm_cost, opens: '/app-ad/ark-data-home' },
    ark_purchase_order_gmv1d: { label: '广告支付金额', shown: ['now', 'period'], unit: 'yuan', unitSource: `${PAGE} (money)`, definition: DEF.ark_purchase_order_gmv1d, opens: '/app-ad/ark-data-home' },
    // sent, not printed by the page
    channel_new_goods_uv: { label: null, shown: [], unit: 'people', unitSource: NAME, definition: null, opens: null },
    add_to_cart_buyer_cnt: { label: null, shown: [], unit: 'people', unitSource: NAME, definition: null, opens: null },
    refund_num: { label: null, shown: [], unit: 'yuan', unitSource: NAME, definition: null, opens: null },
    shop_page_uv: { label: null, shown: [], unit: 'people', unitSource: NAME, definition: null, opens: null },
    pay_rate: { label: null, shown: [], unit: null, unitSource: 'none (the unit of a rate is not stated: a fraction or a percentage is not established)', definition: null, opens: null },
    total_access_uv: { label: null, shown: [], unit: 'people', unitSource: NAME, definition: null, opens: null },
    activity_goods_ratio: { label: null, shown: [], unit: null, unitSource: 'none (a share; its scale is not stated)', definition: null, opens: null },
    new_seller_deal_order_uv7d: { label: null, shown: [], unit: 'people', unitSource: NAME, definition: null, opens: null },
});
const NON_CARD_FIELDS = new Set(['current', 'compared', 'hidden', 'count_time', 'metric_trend_data']);

const NUM = /^-?\d+(\.\d+)?$/;
/**
 * A value as the platform spells it. "128.50" is a number; "-" is the page's no-permission marker (it prints *** and 暂无权限查看，请找管理员添加权限); "null" is the platform's textual null;
 * no value at all is a missing value. Nothing else is a number, and none of these is a zero.
 */
export function readCell(v, what) {
    if (v === undefined) return { value: null, status: 'missing' };
    if (typeof v !== 'string') throw changed(`${what}: ${JSON.stringify(v)} is not a text value`);
    if (v === '-') return { value: null, status: 'no_permission' };
    if (v === 'null') return { value: null, status: 'null' };
    if (!NUM.test(v)) throw changed(`${what}: "${v}" is not a number`);
    return { value: Number(v), status: 'ok' };
}
const fen = (yuan) => Math.round(yuan * 100);

function readCard(field, raw, where, kind, hidden) {
    if (!isObject(raw)) throw changed(`${where}.${field} is not an object`);
    if (typeof raw.key !== 'string' || !raw.key) throw changed(`${where}.${field} has no key`);
    const cell = readCell(raw.value, `${where}.${field}.value`);
    const spec = METRICS[field];
    const shownByPage = Boolean(spec) && spec.shown.includes(kind) && (field !== 'ecm_cost' || hidden) && (field !== 'ark_purchase_order_gmv1d' || !hidden);
    return {
        field, metric: raw.key, name: typeof raw.name === 'string' ? raw.name : null, pageLabel: spec?.label ?? null, shownByPage,
        value: cell.value, status: cell.status,
        unit: spec?.unit ?? null, unitSource: spec?.unitSource ?? 'none (a field this tool has not seen)',
        definition: spec?.definition ?? null,
        ...(isObject(raw.extra_info) && Object.keys(raw.extra_info).length ? { extraInfo: raw.extra_info } : {}),
        ...(spec?.dataCenter?.[kind] ? { dataCenterMetric: spec.dataCenter[kind] } : {}),
        ...(spec?.opens ? { opens: spec.opens } : {}),
    };
}

/** The cards of a view: every object field with a key; the ones the page needs must be there. */
function readCards(view, where, kind, required) {
    const hidden = view.hidden;
    const cards = [];
    const extra = [];
    for (const [field, raw] of Object.entries(view)) {
        if (NON_CARD_FIELDS.has(field)) continue;
        if (isObject(raw) && 'key' in raw) cards.push(readCard(field, raw, where, kind, hidden));
        else extra.push(field);
    }
    for (const f of required) if (!cards.some((c) => c.field === f)) throw changed(`${where} has no ${f}`);
    const order = Object.keys(METRICS);
    cards.sort((a, b) => (order.indexOf(a.field) < 0 ? 999 : order.indexOf(a.field)) - (order.indexOf(b.field) < 0 ? 999 : order.indexOf(b.field)));
    return { cards, extra };
}

const BASE_REQUIRED = ['pay_gmv', 'pay_pkg_cnt', 'channel_new_goods_pv', 'refund_num_by_time', 'account_balance', 'shop_page_pv', 'cps_pay_gmv'];
const adCardOf = (hidden) => (hidden ? 'ecm_cost' : 'ark_purchase_order_gmv1d');

// ── 实时: today's cards and the two cumulative hourly series ──

/** The row keys whose hourly series are running totals of the day: an amount or a count (not the rates, not the average order value). */
export const CUMULATIVE_KEYS = Object.freeze(['seller_real_income_amt', 'deal_order_cnt', 'deal_user_num', 'card_click_cnt', 'card_click_user_num', 'add_cart_user_num', 'refund_amt', 'refundAmtV2']);

export function beijingParts(now) {
    const t = new Date(now.getTime() + 8 * 3600 * 1000).toISOString();
    return { date: t.slice(0, 10), hour: Number(t.slice(11, 13)), time: t.slice(0, 19).replace('T', ' ') };
}

function readHours(rows, what) {
    if (!Array.isArray(rows) || rows.length !== 24) throw changed(`${what} is not 24 hourly rows`);
    const keys = new Set();
    const out = rows.map((r, i) => {
        if (!isObject(r) || r.dtm !== String(i).padStart(2, '0')) throw changed(`${what}[${i}] is not the row of hour ${String(i).padStart(2, '0')}`);
        const values = {};
        for (const [k, v] of Object.entries(r)) {
            if (k === 'dtm') continue;
            keys.add(k);
            values[k] = readCell(v, `${what}[${i}].${k}`).value;
        }
        return { hour: r.dtm, numbered: Object.keys(values).length > 0, values };
    });
    return { rows: out, keys: [...keys].sort() };
}

/** The columns of an hourly series: { key: [value|null per numbered hour] }, with the hours they are for. */
export function hourlySeries(hours) {
    const rows = hours.rows.filter((r) => r.numbered);
    return { hours: rows.map((r) => r.hour), series: Object.fromEntries(hours.keys.map((k) => [k, rows.map((r) => (k in r.values ? r.values[k] : null))])) };
}

export function readRealtime(data, { now }) {
    if (!isObject(data) || !isObject(data.realtime_view)) throw changed('首页 key_metric_realtime: the answer has no realtime_view');
    const view = data.realtime_view;
    if (typeof view.hidden !== 'boolean') throw changed('首页 key_metric_realtime: realtime_view.hidden is not a boolean');
    const { cards, extra } = readCards(view, 'realtime_view', 'now', [...BASE_REQUIRED, 'pay_buyer_cnt', adCardOf(view.hidden)]);
    const current = readHours(view.current, 'realtime_view.current');
    const compared = readHours(view.compared, 'realtime_view.compared');
    const checks = {};
    const problems = [];
    const tally = (name, agree, message, detail = {}) => { checks[name] = { agree, ...detail }; if (!agree) problems.push(message); };
    const clock = beijingParts(now);

    // today's series: hours 00..lastHour are numbered, the rest hold nothing
    const numbered = current.rows.filter((r) => r.numbered);
    const lastHour = numbered.length ? Number(numbered[numbered.length - 1].hour) : null;
    const gap = current.rows.some((r, i) => (lastHour === null ? r.numbered : (i <= lastHour) !== r.numbered));
    tally('todaySeriesIsOneRun', !gap, `today's hourly series is not one run of numbered hours from 00 (numbered: ${numbered.map((r) => r.hour).join(',') || 'none'})`, { lastHour });
    // the platform's hour may turn a little after the clock's: one hour behind is reported, more is a problem
    const lag = clock.hour - (lastHour === null ? -1 : lastHour);
    tally('todaySeriesReachesNow', lag === 0 || lag === 1 || (lastHour === null && clock.hour === 0), `today's series ends at hour ${lastHour === null ? 'none' : String(lastHour).padStart(2, '0')} but it is ${String(clock.hour).padStart(2, '0')}:xx in Beijing`, { lastHour, nowHour: clock.hour, behindHours: lastHour === null ? null : lag });
    tally('yesterdaySeriesIsFullDay', compared.rows.every((r) => r.numbered), `yesterday's hourly series has hours without numbers (${compared.rows.filter((r) => !r.numbered).map((r) => r.hour).join(',')})`);

    // each card that names a row key is the latest hour of that row (the series are running totals)
    const latest = lastHour === null ? null : current.rows[lastHour];
    const compareCards = [];
    if (latest) {
        for (const c of cards) {
            if (!(c.metric in latest.values) || c.value === null) continue;
            const row = latest.values[c.metric];
            const same = row !== null && (c.unit === 'yuan' ? fen(row) === fen(c.value) : row === c.value);
            compareCards.push({ field: c.field, metric: c.metric, card: c.value, hour: latest.hour, row, agree: same });
        }
        tally('cardsAreLatestHour', compareCards.every((x) => x.agree), `cards differ from the latest hour's row: ${compareCards.filter((x) => !x.agree).map((x) => `${x.field} ${x.card} ≠ ${x.row}`).join('; ')}`, { compared: compareCards.length });
    }
    // a running total never goes down
    const downs = [];
    for (const [what, hours] of [['today', current], ['yesterday', compared]]) {
        for (const k of CUMULATIVE_KEYS) {
            let prev = null;
            for (const r of hours.rows) {
                if (!r.numbered || r.values[k] === undefined || r.values[k] === null) continue;
                if (prev !== null && r.values[k] < prev) { downs.push(`${what} ${k} at ${r.hour}: ${r.values[k]} < ${prev}`); break; }
                prev = r.values[k];
            }
        }
    }
    tally('seriesNeverDecrease', downs.length === 0, `a running total goes down: ${downs.join('; ')}`, { keys: CUMULATIVE_KEYS.length });
    return { hidden: view.hidden, cards, extraFields: extra, current, compared, lastHour, clock, checks, problems };
}

// ── 近1/7/30日: the cards, the statistics date and the 30-day series ──

export function readPeriod(data, { period, now }) {
    const days = PERIODS[period]?.days;
    if (!days) throw new XhsError('USAGE', `period ${period} is not a date switch of the key data (now, 1, 7, 30)`, { exitCode: 2 });
    if (!isObject(data) || !isObject(data.home_page_metric_view)) throw changed('首页 key_metric: the answer has no home_page_metric_view');
    const view = data.home_page_metric_view;
    if (typeof view.hidden !== 'boolean') throw changed('首页 key_metric: home_page_metric_view.hidden is not a boolean');
    if (typeof view.count_time !== 'string' || !/^\d{8}$/.test(view.count_time)) throw changed(`首页 key_metric: count_time ${JSON.stringify(view.count_time)} is not YYYYMMDD`);
    const date = `${view.count_time.slice(0, 4)}-${view.count_time.slice(4, 6)}-${view.count_time.slice(6, 8)}`;
    if (!Array.isArray(view.metric_trend_data)) throw changed('首页 key_metric: metric_trend_data is not a list');
    const { cards, extra } = readCards(view, 'home_page_metric_view', 'period', [...BASE_REQUIRED, 'good_avg_score', adCardOf(view.hidden)]);
    const trend = view.metric_trend_data.map((r, i) => {
        if (!isObject(r) || typeof r.dtm !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(r.dtm)) throw changed(`metric_trend_data[${i}] has no date`);
        if (typeof r.pay_gmv !== 'number' || !Number.isFinite(r.pay_gmv) || r.pay_gmv < 0) throw changed(`metric_trend_data[${i}].pay_gmv ${JSON.stringify(r.pay_gmv)} is not an amount`);
        return { date: r.dtm, payGmv: r.pay_gmv };
    });
    const checks = {};
    const problems = [];
    const tally = (name, agree, message, detail = {}) => { checks[name] = { agree, ...detail }; if (!agree) problems.push(message); };
    const clock = beijingParts(now);
    const yesterday = addDays(clock.date, -1);
    checks.statisticsDate = { date, yesterday, isYesterday: date === yesterday };
    const consecutive = trend.length === TREND_DAYS && trend.every((r, i) => r.date === addDays(date, i - (TREND_DAYS - 1)));
    tally('trendIsThirtyDaysToStatisticsDate', consecutive, `the daily series is not ${TREND_DAYS} consecutive days ending ${date} (${trend.length} rows, ${trend[0]?.date ?? '-'} .. ${trend[trend.length - 1]?.date ?? '-'})`);
    const gmv = cards.find((c) => c.field === 'pay_gmv');
    if (consecutive && gmv && gmv.value !== null) {
        const sum = trend.slice(-days).reduce((a, r) => a + fen(r.payGmv), 0);
        tally('cardIsSumOfLastDays', sum === fen(gmv.value), `支付金额 of ${PERIODS[period].label} is ${gmv.value}, the last ${days} day(s) of the daily series add up to ${sum / 100}`, { days, series: sum / 100, card: gmv.value });
    }
    return { hidden: view.hidden, cards, extraFields: extra, statisticsDate: date, window: { from: addDays(date, 1 - days), to: date }, trend, clock, checks, problems };
}

/** The realtime view's yesterday (its last hour) against the 近1日 view of the same day: the cards the two share. */
export function compareYesterday(realtime, period1) {
    if (!realtime.compared.rows.every((r) => r.numbered)) return null;
    const last = realtime.compared.rows[23].values;
    const rows = [];
    for (const c of realtime.cards) {
        const p = period1.cards.find((x) => x.field === c.field);
        if (!p || p.value === null || c.metric === undefined || !(c.metric in last) || last[c.metric] === null) continue;
        const money = c.unit === 'yuan';
        rows.push({ field: c.field, realtimeYesterday: last[c.metric], periodOneDay: p.value, agree: money ? fen(last[c.metric]) === fen(p.value) : last[c.metric] === p.value });
    }
    const problems = rows.filter((r) => !r.agree).map((r) => `${r.field}: the realtime view's yesterday is ${r.realtimeYesterday}, the 近1日 view says ${r.periodOneDay} (the two are computed separately; which is right is not established)`);
    return { date: period1.statisticsDate, compared: rows.length, agree: rows.filter((r) => r.agree).length, rows, problems };
}

// ── 待办 ──

/** What a todo type stands for, by the page's code and the capture; `sameAs` only where the count was held to the page it leads to. */
export const TODO_TYPES = Object.freeze({
    PACKAGE_SHIPMENT: Object.freeze({ means: '待发货订单数', sameAs: 'orders --tab wait-delivery (the total of the 待发货 tab)' }),
    AFTER_SALE: Object.freeze({ means: '待处理售后单数', sameAs: 'aftersales (the tab counts)' }),
    VIOLATION: Object.freeze({ means: '违规待处理数', sameAs: null }),
    CATEGORY_CHECK: Object.freeze({ means: '店铺可售类目待确认（没有计数）', sameAs: null }),
    NEW_MERCHANT_TODO: Object.freeze({ means: '新商必做三任务（页面代码）', sameAs: null }),
    PROMOTION_RECOMMEND: Object.freeze({ means: '推荐营销工具（页面代码：点击打开工具选择，不是计数）', sameAs: null }),
});

export function readTodos(data) {
    if (!isObject(data) || !Array.isArray(data.to_do_list)) throw changed('首页 todolist: the answer has no to_do_list');
    const items = data.to_do_list.map((t, i) => {
        if (!isObject(t)) throw changed(`to_do_list[${i}] is not an object`);
        for (const f of ['title', 'type']) if (typeof t[f] !== 'string' || !t[f]) throw changed(`to_do_list[${i}].${f} is not a text`);
        const m = /^(.+?)：(\d+)$/.exec(t.title);
        const spec = TODO_TYPES[t.type];
        return {
            type: t.type, known: Boolean(spec), means: spec?.means ?? null, title: t.title, label: m ? m[1] : t.title, count: m ? Number(m[2]) : null, countFrom: m ? 'the title text' : null,
            subTitle: typeof t.sub_title === 'string' && t.sub_title ? t.sub_title : null,
            action: { name: typeof t.action_name === 'string' ? t.action_name : null, link: typeof t.action_link === 'string' ? t.action_link : null },
            ...(spec?.sameAs ? { sameAs: spec.sameAs } : {}),
        };
    });
    return { items, withheld: ['app_action_link', 'sub_title_icon'] };
}

// ── 经营建议 ──

function readAdviceList(list, name, which, secrets) {
    if (!Array.isArray(list)) throw changed(`首页 query_management_advice: ${name} is not a list`);
    return list.map((a, i) => {
        if (!isObject(a)) throw changed(`${name}[${i}] is not an object`);
        if (typeof a.title !== 'string' || !a.title) throw changed(`${name}[${i}].title is not a text`);
        const bizType = typeof a.biz_type === 'string' ? a.biz_type : null;
        const bizId = typeof a.biz_id === 'string' && a.biz_id ? a.biz_id : null;
        // an item for the shop (or a live) is keyed by the account's own id: it is not returned, and not left in a link either; an item for a product is keyed by the item id
        if (bizId && bizType !== 'ITEM') secrets.add(bizId);
        const act = isObject(a.action) ? a.action : null;
        return {
            list: which, title: a.title, subTitle: typeof a.sub_title === 'string' && a.sub_title ? a.sub_title : null, type: typeof a.diagnosis_detail_type === 'string' ? a.diagnosis_detail_type : null,
            bizType, ...(bizId && bizType === 'ITEM' ? { itemId: bizId } : {}), tag: typeof a.pic_tag === 'string' ? a.pic_tag : null, entrance: typeof a.entrance === 'string' ? a.entrance : null,
            action: act ? { name: typeof act.name === 'string' ? act.name : null, type: typeof act.type === 'string' ? act.type : null, link: typeof act.link === 'string' ? act.link : null } : null,
        };
    });
}

export function readAdvice(data) {
    if (!isObject(data)) throw changed('首页 query_management_advice: the answer\'s data is not an object');
    const secrets = new Set();
    // the page shows the diagnosis list first, then the management one
    const items = [
        ...readAdviceList(data.diagnosis_advice_list, 'diagnosis_advice_list', 'diagnosis', secrets),
        ...readAdviceList(data.management_recommendation_list, 'management_recommendation_list', 'management', secrets),
    ];
    for (const it of items) {
        if (!it.action?.link) continue;
        for (const s of secrets) it.action.link = it.action.link.split(s).join('<id withheld>');
    }
    return { items, counts: { diagnosis: data.diagnosis_advice_list.length, management: data.management_recommendation_list.length }, withheld: ['pic', 'biz_id (the seller id, for an item of the shop)'] };
}

// ── 消息中心 ──

const stamp = (ms) => new Date(ms + 8 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);

export function readGroupMessages(data) {
    if (!isObject(data) || !Array.isArray(data.group_messages)) throw changed('首页 latest_group_mgs: the answer has no group_messages');
    const groups = data.group_messages.map((g, i) => {
        if (!isObject(g) || typeof g.group_name !== 'string' || !isObject(g.msg)) throw changed(`group_messages[${i}] has no group_name or msg`);
        const m = g.msg;
        for (const f of ['id', 'subject']) if (typeof m[f] !== 'string' || !m[f]) throw changed(`group_messages[${i}].msg.${f} is not a text`);
        if (typeof m.create_time !== 'number' || !Number.isFinite(m.create_time)) throw changed(`group_messages[${i}].msg.create_time is not a time`);
        if (m.status !== 0 && m.status !== 1) throw changed(`group_messages[${i}].msg.status ${JSON.stringify(m.status)} is not 0 or 1`);
        const buttons = isObject(m.msg_buttons)
            ? [...(m.msg_buttons.external_buttons ?? []).map((b) => ({ ...b, internal: false })), ...(m.msg_buttons.internal_buttons ?? []).map((b) => ({ ...b, internal: true }))]
            : [];
        return {
            group: g.group_name, id: m.id, subject: m.subject, summary: typeof m.abstract_content === 'string' ? m.abstract_content : null, category: { id: m.category_id ?? null, name: m.category_name ?? null },
            level: m.information_level ?? null, type: m.msg_type_code ?? null, createdAt: stamp(m.create_time), createdTs: Math.floor(m.create_time / 1000), status: m.status, unread: m.status === 0,
            buttons: buttons.filter((b) => isObject(b)).map((b) => ({ text: typeof b.text === 'string' ? b.text : null, link: typeof b.link === 'string' ? b.link : null, internal: b.internal })),
        };
    });
    return { groups, unread: groups.filter((g) => g.unread).length, withheld: ['body', 'popup_content', 'category_icon'] };
}

export function readUnreadCount(data) {
    if (!isObject(data) || !Number.isInteger(data.unread_msg_count) || data.unread_msg_count < 0) throw changed('首页 unread-count: unread_msg_count is not a count');
    return data.unread_msg_count;
}

/** The messages shown cannot be more unread than the platform's own unread count. */
export function messageChecks({ messages, unread }) {
    if (!messages || typeof unread !== 'number') return { checks: {}, problems: [] };
    const agree = messages.unread <= unread;
    return {
        checks: { unreadWithinCount: { agree, shownUnread: messages.unread, platformUnread: unread } },
        problems: agree ? [] : [`${messages.unread} unread message(s) are shown but the platform's unread count is ${unread}`],
    };
}
