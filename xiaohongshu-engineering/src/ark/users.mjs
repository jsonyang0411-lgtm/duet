// 用户 (users), read only: 用户资产 (/app-promotion/user-assets, promotionark), 购物粉丝团 (/app-promotion/shopping-fan-group, promotionark), 人群运营 and 运营计划
// (/app-circle/crm-crowd-operation, /operation-plan, ark-app-circle) and the 短信模板 of 短信管理 (/ark/ecrm/short_messages, the legacy ark). Pure: the requests the pages
// send (captured 2026-10-08) and a strict reading of each answer.
//
// What the platform's numbers mean comes from the page code (promotionark chunk 384): the five user types (203 了解 … 207 亲密) with the page's own definitions, the
// comparison of every card ("较30日前": diff_length 30), the periods offered, the 新客 repeat window. Counts are people (人); 年支付金额 and 客单 are 元 by the page's own graph
// title ("成交金额（元）") and by the reconciliation with the orders (docs/VALIDATION.md §三十一, and §三十四 F12 for what the pay cards count: PAY_SEMANTICS); 复购频次 is times
// (次); "同行" figures are the platform's benchmark, read as such and never judged by.
//
// Never sent: creating, editing or deleting a crowd (crm/crowd), the crowd estimate and insight creation, creating or cancelling an operation plan (POST crm/activity,
// crm/activity_cancel), creating or deleting an SMS template (POST / DELETE crm/sms_template), the SMS test send, switching the fan group (switch_type without is_query:
// true — src/read-guard.mjs refuses it). Never returned by default: the seller id the answers carry, the authors of the content rows (name, id, avatar), the creator and
// updater of a crowd, the rows of the lists never seen with a row (运营计划, 短信模板).

import { XhsError } from '../errors.mjs';

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export const USERS_APP = 'promotionark';
export const CIRCLE_APP = 'ark-app-circle';
export const SMS_APP = 'ark';

export const PATHS = Object.freeze({
    assetConfig: '/api/edith/crm/user_crowd_asset_config_v2',
    assetOverview: '/api/edith/crm/user_crowd_asset_overview',
    sceneDetail: '/api/edith/crm/user_crowd_scene_detail',
    contentDetail: '/api/edith/crm/user_crowd_content_detail',
    display: '/api/edith/display',
    benefitDisplay: '/api/edith/v1/fans_group/benefit/display',
    switchType: '/api/edith/shopping_fans_group/switch_type',
    crowds: '/api/edith/crm/crowd_v2',
    plans: '/api/edith/crm/activity',
    smsTemplates: '/api/edith/crm/sms_template',
});

/** The user types of 用户资产 (page code: the enum Y and the map o4) with the page's own definitions (the tooltips o2). */
export const USER_TYPES = Object.freeze({
    acknowledge: Object.freeze({ code: 203, name: '了解', definition: '近30日内看过本店铺商品/内容至少1次的去重人数（浏览商品/店铺页/个人页、阅读笔记、观看直播，含蒲公英合作；一个人看过多次计为一人）' }),
    interest: Object.freeze({ code: 204, name: '兴趣', definition: '近30日内对本店商品或内容有过至少1次深度互动的去重人数（收藏、评论、分享、关注、点击商卡或蓝链、领券、加购、咨询客服、入会、进群等）' }),
    new: Object.freeze({ code: 205, name: '新客', definition: '近365天购买天数=1天的用户' }),
    repeat: Object.freeze({ code: 206, name: '老客', definition: '近365天购买天数>1天的用户' }),
    lots: Object.freeze({ code: 207, name: '亲密', definition: '近365天购买天数>1天、且近30天内有看直播、评论、收藏或点赞笔记、群聊发言、加购等互动之一的用户' }),
});
const TYPE_BY_CODE = new Map(Object.entries(USER_TYPES).map(([key, t]) => [t.code, { key, ...t }]));
/** The periods the page offers (enum G, days) and the 新客 repeat windows (enum W, days, default 180). */
export const PERIODS = Object.freeze([1, 7, 30, 180, 365]);
export const REBUY_PERIODS = Object.freeze([30, 60, 90, 180]);
export const DEFAULT_REBUY = 180;
/** The content sources of the 来源分析 / 成交分析 list (enum Q). */
export const CONTENT_KEYS = Object.freeze(['笔记', '直播', '商品', '商品卡']);
/** Every card compares with the same figure 30 days earlier (the page labels it 较30日前). */
export const DIFF_LENGTH = 30;

// ── values ──

/** A card value: a number, or numeric text; "-", "" and null are missing (not 0). */
export function cardValue(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? { value: v } : { value: null, bad: true };
    if (v === null || v === undefined) return { value: null, missing: true };
    const t = String(v).trim();
    if (t === '' || t === '-') return { value: null, missing: true };
    if (/^-?\d+(\.\d+)?$/.test(t)) return { value: Number(t) };
    return { value: null, bad: true };
}

/** A card's change against 30 days earlier: "+123" (people, the same unit as the card), "+1.23%" (percent), "-" (nothing to compare); the platform also answers the literal text "undefined". */
export function cardDiff(v) {
    const raw = v === undefined ? null : v;
    const t = raw === null ? '' : String(raw).trim();
    if (t === '' || t === '-' || t === 'undefined' || t === 'null') return { raw, change: null, kind: 'none' };
    let m = t.match(/^([+-]?\d+(?:\.\d+)?)%$/);
    if (m) return { raw, change: Number(m[1]), kind: 'percent' };
    m = t.match(/^([+-]?\d+(?:\.\d+)?)$/);
    if (m) return { raw, change: Number(m[1]), kind: 'absolute' };
    return { raw, change: null, kind: 'unreadable' };
}

const DAY = /^\d{8}$/;
const asDate = (dtm) => `${dtm.slice(0, 4)}-${dtm.slice(4, 6)}-${dtm.slice(6, 8)}`;

/** The cards of a list ({title, value, diff, card_no?}): each value read as a card value, the change beside it. */
function readCards(list, what, problems) {
    if (list === undefined || list === null) return null;
    if (!Array.isArray(list)) throw changed(`${what} is not a list`);
    return list.map((c, i) => {
        if (!isObject(c) || typeof c.title !== 'string') throw changed(`${what} card ${i} has no title`);
        const v = cardValue(c.value);
        if (v.bad) problems.push(`${what} 「${c.title}」: the value ${JSON.stringify(c.value)} is not a number`);
        return { title: c.title, value: v.value, ...(v.missing ? { missing: true } : {}), diff: cardDiff(c.diff), ...(c.card_no !== undefined ? { cardNo: c.card_no } : {}) };
    });
}

// ── 用户资产 ──

/** The config request: the statistics day the page starts from (yesterday, Beijing, YYYYMMDD) and version 10. */
export const configQuery = (dtm) => ({ dtm, version: 10 });

/** The config: the statistics day the platform answers (the page then uses it) and the user types it knows, each with its recommended crowd. */
export function readAssetConfig(data) {
    if (!isObject(data)) throw changed('用户资产配置: the answer\'s data is not an object');
    if (typeof data.dtm !== 'string' || !DAY.test(data.dtm)) throw changed(`用户资产配置: the statistics day ${JSON.stringify(data.dtm)} is not YYYYMMDD`);
    if (!Array.isArray(data.configs)) throw changed('用户资产配置: the answer has no configs list');
    const types = data.configs.map((c, i) => {
        if (!isObject(c) || !Number.isInteger(c.sellerUserType)) throw changed(`用户资产配置 ${i} has no sellerUserType`);
        return { code: c.sellerUserType, name: c.name ?? null, key: TYPE_BY_CODE.get(c.sellerUserType)?.key ?? null, recommendCrowdId: c.recommendCrowdId ?? null, suggestions: Array.isArray(c.opSuggestions) ? c.opSuggestions.length : null };
    });
    return { dtm: data.dtm, date: asDate(data.dtm), types, groups: Array.isArray(data.newCrowdParents) ? data.newCrowdParents.map((g) => g?.name ?? null) : null };
}

/** The overview request (the page's body, key order included). */
export const overviewBody = (dtm) => ({ dtm, diff_length: DIFF_LENGTH });

/**
 * The overview: the size of each user type on the statistics day, with its change against 30 days earlier. A type the platform does not answer is listed as not answered —
 * never as 0 (the account checked had no 老客 and no 亲密: those two were not in the answer).
 */
export function readAssetOverview(data, { dtm }) {
    if (!isObject(data)) throw changed('用户资产总览: the answer\'s data is not an object');
    if (data.dtm !== dtm) throw changed(`用户资产总览: answered the day ${JSON.stringify(data.dtm)} for ${dtm}`);
    if (!isObject(data.user_type_card_info_map)) throw changed('用户资产总览: the answer has no user_type_card_info_map');
    const problems = [];
    const cards = {};
    for (const [code, c] of Object.entries(data.user_type_card_info_map)) {
        if (!isObject(c)) throw changed(`用户资产总览 type ${code} is not an object`);
        const v = cardValue(c.value);
        if (v.bad) problems.push(`用户资产总览 type ${code}: the value ${JSON.stringify(c.value)} is not a number`);
        cards[code] = { code: Number(code), key: TYPE_BY_CODE.get(Number(code))?.key ?? null, title: c.title ?? null, value: v.value, diff: cardDiff(c.diff) };
    }
    const notAnswered = [...TYPE_BY_CODE.keys()].filter((code) => !(String(code) in cards));
    return { cards, notAnswered, problems };
}

/** One user type's detail request, as the page sends it for each type (seller_user_type first; rebuy_period only for 新客). */
export function sceneBody({ type, dtm, period, rebuy }) {
    return { seller_user_type: type, dtm, date_period: period, ads_type: 'all', diff_length: DIFF_LENGTH, ...(type === USER_TYPES.new.code && rebuy !== undefined ? { rebuy_period: rebuy } : {}) };
}

/**
 * What each part of a type's detail covers (live, 2026-10-08: the same type asked for 1, 7 and 30 days): the trend is the type's size day by day over the last 30 days —
 * or the period, when it is longer — ending on the statistics day (1, 7 and 30 answered the same 31 days); the scene and trade cards are the period's (they differ); the pay
 * cards are the last 365 days whatever the period (年支付金额, 年支付人数, 客单: 1 and 30 answered the same); the long-term value is by month.
 */
export const DETAIL_WINDOWS = Object.freeze({
    trend: 'the type\'s size, day by day, over the last 30 days or the period when it is longer, ending on the statistics day (no day before the account\'s first data)',
    scenes: 'the period asked', trades: 'the period asked', pays: 'the last 365 days, whatever the period (年支付金额, 年支付人数, 客单)', ltv: 'by month',
});
export const trendDays = (period) => Math.max(period, 30) + 1;

/**
 * What the pay cards (支付人数 / 支付金额 / 客单) and the 新客 monthly first purchase count — read off the order list and the after-sale list of one account (2026-10-13;
 * docs/VALIDATION.md §三十四 F12): the figures of every day of the trend, both months, the totals and the 30-day comparison were reproduced, and again on a statistics day
 * outside that sample. An inference from one small account, said as such: the refund boundary, partial refunds, freight, deposit-and-balance presales and a buyer who paid on
 * two different days were not seen. Nothing here is a judgment about the account; it tells the reader what the number is, so it is not set against the wrong one.
 */
export const PAY_SEMANTICS = Object.freeze({
    amount: 'yuan: the buyer\'s payment plus the platform\'s subsidy (the orders\' actualSellerReceiveAmount, not actualPaid) — the measure 数据中心 calls 支付金额',
    refunds: 'gross: a refund made after the day of payment does not reduce it, and a past day is not rewritten; an order refunded IN FULL on the day it was paid is left out as a '
        + 'whole (not by amount). Whether the line is "within 30 minutes", "the same day" or "before that day\'s snapshot" could not be told apart; a partial refund on the day was not seen',
    person: 'a distinct buyer userId of the orders — not a phone number, a nickname or a receiver',
    day: 'an order paid after the statistics day (Beijing day) is not in it; the statistics day is the config\'s (inferred: the latest day every part is computed — asking a newer day '
        + 'yourself answered the overview and the new customers, but the carrier cards as 0, which is not yet computed rather than measured)',
    newCustomer: '新客 here is 近365天购买天数 = 1 天 (a person who paid on two different dates is 老客); 数据中心 buyer analysis\'s 「新客」 (never bought before the window) is another '
        + 'definition — the two do not reconcile',
    reconciliation: 'against the orders: 支付人数 and 支付金额 are the distinct buyers and the actualSellerReceiveAmount of the counted orders, so an order refunded after the day of '
        + 'payment is in them — the orders\' net (paid minus refunded) takes it out, and the two then differ by those refunds (on the one account read, by the whole difference)',
});

/**
 * One user type's detail: the daily trend of its size, the scene cards (了解 / 兴趣: who read, watched, browsed), the trade cards (by carrier), the pay cards (people, amount,
 * per customer, repeat frequency and the platform's peer benchmark) and, for 新客, the monthly long-term value — each over its own window (DETAIL_WINDOWS). Strict: the answer
 * must be the type, period and day asked. Checks: the trend is ascending, ends on the statistics day and has no more days than its window; 年支付金额 / 年支付人数 is the 客单 to
 * within 1 (rounding not established); each month's LTV is its first purchase plus its repeat purchases. The seller id the answer carries is not returned.
 */
export function readSceneDetail(data, { type, period, dtm, rebuy }) {
    if (!isObject(data)) throw changed('用户资产明细: the answer\'s data is not an object');
    if (data.seller_user_type !== type) throw changed(`用户资产明细: answered the type ${JSON.stringify(data.seller_user_type)} for ${type}`);
    if (Number(data.date_period) !== period) throw changed(`用户资产明细: answered the period ${JSON.stringify(data.date_period)} for ${period}`);
    if (data.dtm !== dtm) throw changed(`用户资产明细: answered the day ${JSON.stringify(data.dtm)} for ${dtm}`);
    if (rebuy !== undefined && Number(data.rebuy_period) !== rebuy) throw changed(`用户资产明细: answered the repeat window ${JSON.stringify(data.rebuy_period)} for ${rebuy}`);
    const problems = [];
    const notes = [];
    const checks = {};
    if (!Array.isArray(data.total_crowd_trend_list)) throw changed('用户资产明细: the answer has no total_crowd_trend_list');
    const trend = data.total_crowd_trend_list.map((p, i) => {
        if (!isObject(p) || typeof p.x_value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(p.x_value)) throw changed(`用户资产明细 trend point ${i} has no date`);
        const v = cardValue(p.y_value);
        if (v.bad) problems.push(`trend ${p.x_value}: ${JSON.stringify(p.y_value)} is not a number`);
        return { date: p.x_value, value: v.value };
    });
    if (trend.length) {
        const ordered = trend.every((p, i) => i === 0 || p.date > trend[i - 1].date);
        checks.trendOrder = ordered;
        if (!ordered) problems.push('the trend is not in ascending date order (or repeats a day)');
        checks.trendEnd = trend.at(-1).date === asDate(dtm);
        if (!checks.trendEnd) problems.push(`the trend ends on ${trend.at(-1).date}, not on the statistics day ${asDate(dtm)}`);
        const days = trendDays(period);
        if (trend.length > days) problems.push(`the trend has ${trend.length} days for a window of ${days}`);
        if (trend.length < days) notes.push(`the trend has ${trend.length} of ${days} days: it starts on ${trend[0].date} (no earlier day answered)`);
    }
    const pays = readCards(data.pay_info_list, 'pay_info_list', problems);
    if (pays?.length) {
        const by = (re) => pays.find((c) => re.test(c.title));
        const people = by(/支付人数/);
        const amount = by(/支付金额/);
        const per = by(/客单/);
        if ([people?.value, amount?.value, per?.value].every((v) => typeof v === 'number') && people.value > 0) {
            checks.perCustomer = Math.abs(amount.value / people.value - per.value) < 1;
            if (!checks.perCustomer) problems.push(`「${per.title}」 is not 「${amount.title}」 / 「${people.title}」`);
        }
    }
    let ltv = null;
    if (data.new_user_long_term_value !== undefined && data.new_user_long_term_value !== null) {
        if (!Array.isArray(data.new_user_long_term_value)) throw changed('new_user_long_term_value is not a list');
        let agree = 0;
        ltv = data.new_user_long_term_value.map((m, i) => {
            if (!isObject(m) || typeof m.x_value !== 'string') throw changed(`long-term value ${i} has no month`);
            const graph = (g, what) => {
                if (!isObject(g) || !Array.isArray(g.values)) throw changed(`long-term value ${m.x_value}: ${what} has no values`);
                return { name: g.graph_name ?? null, values: Object.fromEntries(g.values.map((x) => { const v = cardValue(x?.value); if (v.bad) problems.push(`long-term value ${m.x_value}: ${x?.value_name} is not a number`); return [x?.value_name, v.value]; })) };
            };
            const out = { month: m.x_value, people: graph(m.y_num_graph, 'y_num_graph'), money: graph(m.y_money_graph, 'y_money_graph') };
            const names = Object.keys(out.money.values);
            const first = names.find((n) => /首购金额/.test(n));
            const again = names.find((n) => /复购金额/.test(n));
            const total = names.find((n) => /LTV/.test(n));
            const [a, b, c] = [out.money.values[first], out.money.values[again], out.money.values[total]];
            if ([a, b, c].every((v) => typeof v === 'number')) {
                if (Math.abs(a + b - c) < 0.05) agree += 1;
                else problems.push(`long-term value ${m.x_value}: 「${total}」 is not 「${first}」 + 「${again}」`);
            }
            return out;
        });
        checks.ltv = { checked: ltv.length, agree };
    }
    return {
        type, period, dtm, rebuyPeriod: data.rebuy_period ?? null, trend,
        scenes: readCards(data.scene_type_list, 'scene_type_list', problems), trades: readCards(data.trade_scene_list, 'trade_scene_list', problems), pays, ltv,
        userTypes: Array.isArray(data.user_type_list) ? data.user_type_list.length : null, checks, problems, notes,
    };
}

/** The content source request (the page's body). */
export function contentBody({ type, dtm, period, key, page = 1, size = 10 }) {
    return { dtm, diff_length: DIFF_LENGTH, seller_user_type: type, date_period: period, ads_type: 'all', selected_key: key, page_no: page, page_size: size, query_all: false };
}

/**
 * The fields of a content row this tool has seen (笔记, 直播, 商品, 商品卡; live 2026-10-08); anything else is withheld (with its name) unless --raw. The author
 * (content_user_info) is personal: --raw only.
 */
const CONTENT_FIELDS = Object.freeze(['content_type', 'title', 'content_id', 'note_count_info', 'trade_note_flag', 'more_info_link', 'source_content_cow_infos', 'cover', 'live_id', 'open_flag', 'sku_id']);

/** The content source list of one user type: the cards of the source, the contents, their count. Strict on the type, period, day and source asked. */
export function readContentDetail(data, { type, period, dtm, key }, { raw = false } = {}) {
    if (!isObject(data)) throw changed('内容来源: the answer\'s data is not an object');
    if (data.seller_user_type !== type || Number(data.date_period) !== period || data.dtm !== dtm) {
        throw changed(`内容来源: answered type ${JSON.stringify(data.seller_user_type)}, period ${JSON.stringify(data.date_period)}, day ${JSON.stringify(data.dtm)} for ${type}, ${period}, ${dtm}`);
    }
    if (data.ads_type !== undefined && data.ads_type !== 'all') throw changed(`内容来源: answered ads_type ${JSON.stringify(data.ads_type)} for all`);
    if (!Number.isInteger(data.total_num) || data.total_num < 0) throw changed(`内容来源: total_num ${JSON.stringify(data.total_num)} is not a row count`);
    if (!isObject(data.source_content_info_map) || !Array.isArray(data.source_content_info_map[key])) throw changed(`内容来源: the answer has no list for 「${key}」`);
    const problems = [];
    const withheld = new Set();
    const cards = isObject(data.source_card_info_map) ? readCards(data.source_card_info_map[key], `source cards 「${key}」`, problems) : null;
    const rows = data.source_content_info_map[key].map((r, i) => {
        if (!isObject(r)) throw changed(`内容来源 row ${i} is not an object`);
        if (raw) return r;
        const out = {};
        for (const [k, v] of Object.entries(r)) {
            if (CONTENT_FIELDS.includes(k)) out[k] = v;
            else withheld.add(k);
        }
        return out;
    });
    return { key, total: data.total_num, rows, cards, columns: Array.isArray(data.source_content_row_names) ? data.source_content_row_names : null, withheld: [...withheld].sort(), problems };
}

// ── 购物粉丝团 ──

/** The two display checks the page sends (create_source ARK). */
export const DISPLAY_TYPES = Object.freeze({ EARLY_BIRD_ACTIVITY: '早鸟活动', EXCLUSIVE_DISCOUNT: '专属优惠' });
export const displayBody = (type) => ({ create_source: 'ARK', type });
/** The page's own query form of switch_type (a constant in its code); the guard lets nothing else through. */
export const SWITCH_QUERY = Object.freeze({ group_type: 3, source: 5, is_query: true });

/** These answers carry their own verdict in data.result: a false one is the platform's "no". */
function resultSuccess(data, what) {
    if (!isObject(data)) throw changed(`${what}: the answer's data is not an object`);
    if (data.result !== undefined) {
        if (!isObject(data.result) || typeof data.result.success !== 'boolean') throw changed(`${what}: data.result has no success`);
        if (!data.result.success) throw new XhsError('PLATFORM_ERROR', `${what}: the platform answered result.success false (${data.result.message ?? data.result.code ?? ''})`, { hint: 'Nothing was returned for it; the outer answer was ok.' });
    }
}
const bool = (data, field, what) => {
    if (typeof data[field] !== 'boolean') throw changed(`${what}: ${field} is not a boolean`);
    return data[field];
};

export function readDisplay(data, type) {
    resultSuccess(data, `展示检查 ${type}`);
    return { type, label: DISPLAY_TYPES[type] ?? null, canDisplay: bool(data, 'can_display', `展示检查 ${type}`), message: data.result?.message ?? null };
}
export function readBenefitDisplay(data) {
    resultSuccess(data, '粉丝团权益');
    const what = '粉丝团权益';
    return {
        canDisplay: bool(data, 'can_display', what), canApplyBreakCircleActivity: bool(data, 'can_apply_break_circle_activity', what),
        canDisplayBreakCircleActivityInfo: bool(data, 'can_display_break_circle_activity_info', what), isActivitySignedUpNotStarted: bool(data, 'is_activity_signed_up_not_started', what),
    };
}
export function readSwitchType(data) {
    resultSuccess(data, '粉丝团类型');
    return { hasSwitchNewFansGroup: bool(data, 'has_switch_new_fans_group', '粉丝团类型') };
}

// ── 人群运营 ──

/** The two tabs of 人群运营 (page code: putForwardUser 官方推荐人群 = custom false, customUser 自定义人群 = custom true), 12 crowds a page. */
export const CROWD_TABS = Object.freeze({ recommended: { custom: false, label: '官方推荐人群' }, custom: { custom: true, label: '自定义人群' } });
export const crowdsQuery = ({ custom, page = 1, size = 12 }) => ({ custom, pageSize: size, pageNo: page, version: 10 });
/** crowdInsightStatus (page code q): 0 生成画像, 1 画像生成中, 2 查看画像, 10 不可洞察. */
export const INSIGHT_STATUS = Object.freeze({ 0: '生成画像', 1: '画像生成中', 2: '查看画像', 10: '不可洞察' });
const CROWD_IDENTITY = Object.freeze(['sellerId', 'createUser', 'updateUser']);
const beijing = (ms) => (Number.isFinite(ms) ? new Date(ms + 8 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19) : null);

/** The crowds of a tab: each with its rule (baseCondition, JSON text read as JSON), estimate, insight state and the platform's reasons; the seller id and the creator and updater only with --raw. */
export function readCrowds(data, { custom }, { raw = false } = {}) {
    if (!isObject(data)) throw changed('人群运营: the answer\'s data is not an object');
    if (!Number.isInteger(data.count) || data.count < 0) throw changed(`人群运营: count ${JSON.stringify(data.count)} is not a row count`);
    const list = data.recCrowdInfoList;      // both tabs answer it, an empty list included (自定义人群, probed 2026-10-08)
    if (!Array.isArray(list)) throw changed('人群运营: the answer has no recCrowdInfoList; a missing list is not an empty result');
    const problems = [];
    const withheld = new Set();
    const rows = list.map((c, i) => {
        if (!isObject(c) || c.id === undefined) throw changed(`人群运营 crowd ${i} has no id`);
        if (c.custom !== custom) throw new XhsError('SCHEMA_MISMATCH', `人群运营 answered a ${c.custom ? 'custom' : 'recommended'} crowd for the ${custom ? 'custom' : 'recommended'} tab: the platform did not apply it`, { hint: 'Nothing was returned.' });
        let rule = c.baseCondition ?? null;
        if (typeof rule === 'string' && rule.trim()) { try { rule = JSON.parse(rule); } catch { problems.push(`crowd ${c.id}: baseCondition is not JSON`); } }
        const estimate = cardValue(c.estimateCrowdCounts);
        if (estimate.bad) problems.push(`crowd ${c.id}: estimateCrowdCounts ${JSON.stringify(c.estimateCrowdCounts)} is not a number`);
        const out = {
            id: c.id, name: c.name ?? null, custom: c.custom, description: c.crowdDesc ?? null, rule, estimate: estimate.value, insightStatus: c.crowdInsightStatus ?? null,
            insightStatusName: INSIGHT_STATUS[c.crowdInsightStatus] ?? null, forbidOpReason: c.forbidOpReason ?? null, forbidInsightReason: c.forbidInsightReason ?? null,
            createTime: beijing(c.createTime), updateTime: beijing(c.updateTime),
        };
        for (const f of CROWD_IDENTITY) if (f in c) { if (raw) out[f] = c[f]; else withheld.add(f); }
        return out;
    });
    return { total: data.count, rows, withheld: [...withheld].sort(), problems };
}

// ── 运营计划、短信模板（账号没有，行从没见过） ──

/** 运营计划: the page's list request (activityType 0, from ark). */
export const plansQuery = ({ page = 1, size = 10 }) => ({ page, size, activityType: 0, from: 'ark' });
/** 短信模板: the page's list request (custom templates, no name filter, 20 a page, from ark). */
export const smsTemplatesQuery = ({ page = 1, size = 20 }) => ({ pageNo: page, pageSize: size, name: '', custom: true, from: 'ark' });

/** A list no row of which was ever seen: its total, and the rows as sent only with --raw. */
export function readUnseen(data, { listField, totalField, what }, { raw = false } = {}) {
    if (!isObject(data)) throw changed(`${what}: the answer's data is not an object`);
    if (!Number.isInteger(data[totalField]) || data[totalField] < 0) throw changed(`${what}: ${totalField} ${JSON.stringify(data[totalField])} is not a row count`);
    if (!Array.isArray(data[listField])) throw changed(`${what}: the answer has no ${listField}; a missing list is not an empty result`);
    const list = data[listField];
    return { total: data[totalField], read: list.length, rows: raw ? list : null, notes: list.length ? [`no row of ${what} was seen before: the rows are withheld (--raw returns them as sent and marks the result sensitive)`] : [`${what}: no record`] };
}
