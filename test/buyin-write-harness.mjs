// Harness for the tests of the 百应 promotion writes (test/buyin-write-promotion.test.mjs, test/buyin-promo-*.test.mjs). Not a test file.
//
// The transport is the REAL PageTransport (counting, `outcomeUnknown`, the request result shapes of pageRequest) with a stand-in for the debugging
// connection, driven through the makeTransport hook of main(): every run counts the transports it made and closed, so a test can assert that no path
// leaks one (and that a usage error made none). The platform behind it is a fake that answers ONLY the shapes the page's code or a capture shows:
// the delivered-products table (captured), /index/getUser (captured), GET /pc/api/autolaunch/getAutoLaunchConf (captured), and the write answers as the
// page reads them (data.success_num, data.fail_data, data.status / reason, data.succ_product_ids, data.error_result, data.succ_product_count,
// data.error_strategy, st). Where nothing shows an answer's shape (batch_close, recover, del, batch_del, operateAutoLaunchConf) the fake answers
// { st: 0, code: 0, msg: '', data: {} } and the tests prove that the read-back decides. Every id, title and number here is made up; every field of a row
// has its own value, so a reader that swaps two fields is caught.

import { main } from '../src/cli.mjs';
import { SITES } from '../src/sites.mjs';
import { PageTransport } from '../src/transport.mjs';

export const SITE = SITES.buyin;
export const SHOP = '9100000000000001';
export const USER = '9200000000000001';

export const pid = (n) => String(1000000000000000000n + BigInt(n)); // product ids
export const nOf = (productId) => Number(BigInt(productId) - 1000000000000000000n); // the n of pid(n)
export const promo = (n) => String(2000000000000000000n + BigInt(n)); // promotion ids
export const strat = (n) => String(3000000000000000000n + BigInt(n)); // strategy ids

/** A row of the 推广管理 main table, the keys of the captured answer with made-up values (a distinct value for each field). */
export const row = (n, over = {}) => ({
    promotion_id: promo(n), product_id: pid(n), title: `测试商品${n}`, cover: `https://example.invalid/cover-${n}.jpg`,
    first_cate_v2: { id: 20000 + n, name: '测试类目' }, price: 8800 + n, origin_price: 9900 + n, is_haitao: false, status: 2,
    return_ratio: -10000, cover_kol_level: 1, cos_ratio: 21 + n, strategy_id: strat(n), cos_ratio_low: 8, cos_ratio_up: 47, cos_ratio_sug: '19',
    similar_prd_count: '4', apply_sample_conf: { apply_style: 1, can_apply_style: true, buy_volume_limit: 26, buy_volume_sug: 27 },
    text_high_light: '', video_high_light: '', seven_day_gmv: 5100 + n, seven_day_order_num: 31 + n, seven_day_kol_num: 41 + n,
    cos_info: {
        cos_ratio: 21 + n, exist_ladder_cos: false, exist_fixed_cos: true, edit_cos: '', cos_ratio_low: 8, cos_ratio_up: 47, cos_ratio_level: {},
        cos_ratio_sug: '19', similar_prd_count: '4', product_level: '', cos_ratio_types: [1], all_cos_ratio_type: 1, cos_ratio_sug_ad: 0,
    },
    strategy_info: { kol_type: [1], all_strategy_id: strat(n), strategy_kol_num: 1, kol_infos: [] },
    over_limit: false, is_channel_main_product: false, open_status: 2,
    all_cos_ratio_data: [{ cos_range: [8, 47], cos_ratio_type: 1, cos_ratio_range_normal: [8, 47], cos_ratio_range_ad: [] }],
    is_next_day_close: false, is_one_day_close: false,
    low_cos_limit_info: { has_low_cos_strategy: false, low_cos_limit: 0, is_low_cos_all_strategy: false },
    ...over,
});

/**
 * A row for a product that has a promotion but no strategy (status 3, the table's 策略关闭): no strategy_id, an empty all_strategy_id, no commission set
 * (cos_ratio -1, the page's "none"). What a REAL such row looks like has never been captured: this is the captured shape with those parts emptied.
 */
export const noStrategyRow = (n, over = {}) => {
    const r = row(n, { status: 3, cos_ratio: -1, ...over });
    delete r.strategy_id;
    r.strategy_info = { kol_type: [], all_strategy_id: '', strategy_kol_num: 0, kol_infos: [] };
    r.cos_info = { ...r.cos_info, cos_ratio: -1, all_cos_ratio_type: 0 };
    return r;
};

/** A row with a double commission: cos_info.cos_ratio_ad is the second value, as the page's code reads it (no captured row has one). */
export const dualRow = (n, ad, over = {}) => {
    const r = row(n, over);
    r.cos_info = { ...r.cos_info, all_cos_ratio_type: 3, cos_ratio_ad: ad };
    return r;
};

/**
 * A row of the strategy drawer's list (GET /pc/api/strategy/getStrategyList) as the PAGE'S CODE reads it — no answer of it has ever been seen, so this is the code's contract
 * with made-up values, not a capture: strategy_id, status (1 生效中 …), valid_kol_range (1 全部达人, 2 指定达人, 3 条件圈选达人), source, cos_ratio, the period, is_del_next_day and
 * operations [{ type, is_grey, hover }] (1 关闭, 2 恢复推广, 3 编辑, 4 复制, 5 删除, 97 详情, 98 修改佣金率 …). An effective strategy offers 关闭 and no 删除 / 恢复推广. Every number has its own value.
 */
export const dstrat = (n) => String(4000000000000000000n + BigInt(n)); // strategy ids that are not a table row's own strategy_id
export const strategyRow = (n, over = {}) => ({
    strategy_id: dstrat(n), status: 1, valid_kol_range: 3, source: 5, cos_ratio: { cos_ratio_type: 2, cos_ratio: 17 + n, ladder_cos_ratio: 0 },
    start_time: '2026-01-01 00:00:00', end_time: '2026-12-31 23:59:59', is_del_next_day: false,
    operations: [{ type: 3, is_grey: false, hover: '' }, { type: 4, is_grey: false, hover: '' }, { type: 1, is_grey: false, hover: '' }, { type: 98, is_grey: false, hover: '' }, { type: 97, is_grey: false, hover: '' }],
    ...over,
});
/** The operations of a strategy in a state: effective (关闭), closed (恢复推广) or ended (删除). */
export const OPS = Object.freeze({
    effective: [3, 4, 1, 98, 97], closed: [2, 4, 97], ended: [5, 4, 97],
});
export const opsOf = (types, grey = []) => types.map((type) => ({ type, is_grey: grey.includes(type), hover: '' }));

/**
 * A row of the 低佣金 drawer's list (GET /pc/api/strategy/getShopLowCosStrategyList) as the PAGE'S CODE reads it — no answer of it has ever been seen: strategy_id, product_info
 * { product_id, name, img, category { name }, price }, cos_ratio { cos_ratio_type, cos_ratio, ladder_cos_ratio, ladder_bar }, kol_type, low_cos_info { low_cos_limit }. `n` is the strategy
 * (dstrat(n)), `productNo` the product (pid(productNo)). Every number has its own value.
 */
export const lowCosRow = (n, productNo = 1, over = {}) => ({
    strategy_id: dstrat(n), product_info: { product_id: pid(productNo), name: `测试商品${productNo}`, img: `https://example.invalid/low-${productNo}.jpg`, category: { name: '测试类目' }, price: 7700 + productNo },
    cos_ratio: { cos_ratio_type: 1, cos_ratio: 4 + n, ladder_cos_ratio: 0, ladder_bar: 600 + n }, kol_type: 1, low_cos_info: { low_cos_limit: 12 + n },
    ...over,
});

const envelope = (data, extra = {}) => ({ st: 0, code: 0, msg: '', data, extra: { log_id: 'log-made-up', now: 1790000000 }, ...extra });

/** The captured shape of GET /pc/api/autolaunch/getAutoLaunchConf, with made-up numbers (every field its own value). */
export const autoLaunchData = (over = {}) => ({
    cos_ratio: 17, sample_configure: { sample_type: 4, apply_style: 8, buy_volume_limit: 33, buy_style: 6, operate_free_type: 7 }, status: 3, auto_num: 44, is_low_cos: false, low_cos_limit: 12,
    ...over,
});

/**
 * The shape of GET /pc/api/strategy/navigation (36 captured answers, one key set) with made-up values: every flag its own pattern, no value the capture holds
 * for an enumeration (version 4, shop type 2, industry zone 3). is_auto_recover is true here so that the switch is offered; a test turns it off.
 */
export const navigationData = (over = {}) => ({
    available_version: [4], old_operating_authority: [{ operate: 1, auth: 3 }, { operate: 2, auth: 4 }], is_use_new: true, is_new_shop: false, version: 4, auto_launch_switch: false,
    display_time: 1790000123, black_units: ['unit-made-up-0001'], shop_type: 2, strategy_single_edit_limit: 150, support_channel: false, is_shop_marketing_coupon: true, is_shop_flow: false,
    industry_zone_status: 3, is_ad_double_cos: false, is_merchant_order: true, is_invoice: false, low_cos_config: { low_cos_status: 9, low_cos_time: '20990101', low_cos_rule_url: 'https://example.invalid/rule' },
    is_cpt_double_cos: true, is_alliance_menu_v2: false, is_cps_invoice: true, is_merchant_cps: false, has_merchant_cps: true, has_merchant_cpt: false, is_multi_level: false, is_mob: true,
    is_product_exemption: false, alliance_cos_uplift: 'u', is_auto_recover: true, is_campaign_battle: true,
    ...over,
});

/** What pageRequest resolves with for an answered request. */
const answered = (payload, body, { status = 200, text } = {}) => ({
    sent: true, status, responseURL: payload.url, contentType: 'application/json', text: text ?? JSON.stringify(body), headerNames: ['content-type'], iframeXhrNative: null,
});

/**
 * The fake platform. `write` picks what a write does:
 *   'ok'        applies it and answers as the page reads it        'ignored'  answers ok but applies nothing
 *   'partial'   applies all but the first target and says so where the answer can (edit_all answers success_num one short; batch_open names the first in
 *               data.fail_data; promotionCreate leaves the first out of succ_product_ids; strategy/create names it in data.error_strategy)
 *   'partial-anon' as 'partial', but the failure names no target
 *   'refuse'    a business refusal (nothing applied)                'lost'     applies it, then the connection to the page fails
 *   'empty'     applies it, answers an empty 200                    'wall'     answers HTTP 429
 *   'login'     a business answer saying the login is gone          'st'       code 0 but st 2001 (the page's own success test fails)
 *   'nocount'   edit_all answers without success_num                'strange'  ok plus a failure-looking part the command has no reading for
 *   'unsent'    the page refuses to start the request (sent:false)  'overcount' edit_all answers a success_num larger than asked
 * `override(payload, state)` may answer any request itself (a malformed read, say); `afterWrite(state, path, body)` runs after a write was applied.
 * `delayDecrease`: a decrease of the commission is accepted but only takes effect later (the row keeps its value). `filter: false`: the product_info
 * filter is not applied (the whole table answers). `unpromoted`: the product ids promotionCreate accepts (it adds a status-3 row for each).
 * `openAnswer`: what the single "open" answers in data (default { status: 0 }; anything but status 0 opens nothing). `autoLaunch`: the setting the
 * getAutoLaunchConf read shows (operate 2 sets its status to 2). `navigation`: the answer of GET /pc/api/strategy/navigation (data). `autoRecover`: the
 * setting GET /api/shop/auto_recover/config shows ({ enabled }); the write sets it and answers with the setting, as the page uses the answer as its state.
 * `normalizeHighlight(text, video) → { text, video }`: what the platform STORES of a product highlight it was sent (default: as sent).
 * `strategies`: the strategy drawer's rows, [{ productId, row }] (row = strategyRow(…)): GET /pc/api/strategy/getStrategyList answers a product's rows page by page; 关闭 (close)
 * replaces the row's 关闭 by 恢复推广, 恢复推广 (recover) the other way round, 删除 (del) removes the row — each only where the row's operations offers it (not greyed out), and
 * otherwise the strategy is named in the answer's data.error_infos (with strategy_id; 'partial-anon': without). `write` modes apply to these writes as to the others.
 * The commission writes on drawer strategies (strategy/edit, strategy/edit_all with strategy ids, batchEditStrategyCosRatio) set the row's cos_ratio at once; with `delayDecrease` a
 * decrease is only SCHEDULED (the row keeps its value and gets the pending marker edit_cos_text, edit_cos_text_ad for a double commission). `lowCos`: the rows of the 低佣金 drawer
 * (lowCosRow(…)), answered page by page by GET /pc/api/strategy/getShopLowCosStrategyList; a strategy that reaches its low_cos_limit leaves it.
 */
export function makePlatform({
    rows = [row(1), row(2), row(3)], write = 'ok', shop = SHOP, delayDecrease = false, filter = true, drift = null, afterWrite = null, override = null,
    unpromoted = [], openAnswer = { status: 0 }, autoLaunch = autoLaunchData(), navigation = navigationData(), autoRecover = { enabled: false }, strategies = [], normalizeHighlight = null,
    lowCos = [],
} = {}) {
    const state = {
        rows: rows.map((r) => structuredClone(r)), write, shop, delayDecrease, filter, log: [], writes: [], reads: [], drift, afterWrite, override, unpromoted: [...unpromoted],
        openAnswer, autoLaunch: structuredClone(autoLaunch), navigation: structuredClone(navigation), autoRecover: structuredClone(autoRecover),
        strategies: strategies.map((e) => structuredClone(e)), strategyReads: [], normalizeHighlight,
        lowCos: lowCos.map((r) => structuredClone(r)), lowCosReads: [],
    };
    const strategyEntry = (id) => state.strategies.find((e) => e.row.strategy_id === id);
    const offers = (entry, type) => entry !== undefined && entry.row.operations.some((o) => o.type === type && !o.is_grey);
    const failure = (entry, id, words) => ({
        strategy_id: id, strategy_type: entry?.row.valid_kol_range ?? 1, cos_ratio: entry?.row.cos_ratio ?? { cos_ratio_type: 1, cos_ratio: 12, ladder_cos_ratio: 0 },
        start_time: entry?.row.start_time ?? '2026-01-01 00:00:00', end_time: entry?.row.end_time ?? '2026-12-31 23:59:59', error_reason: words,
    });
    const byStrategy = (id) => state.rows.find((r) => r.strategy_id === id);
    const byPromotion = (id) => state.rows.find((r) => r.promotion_id === id);
    const byProduct = (id) => state.rows.find((r) => r.product_id === id);
    const removeRows = (predicate) => { state.rows = state.rows.filter((r) => !predicate(r)); };
    /** A commission written to a drawer strategy: a decrease with `delayDecrease` is only scheduled (the row keeps its value and shows the pending marker); anything else applies at once. */
    const applyStrategyCommission = (entry, value, info) => {
        const current = entry.row.cos_ratio?.cos_ratio;
        if (state.delayDecrease && current !== undefined && value < current) {
            entry.row.edit_cos_text = `${value}%`;
            if (info.cos_ratio_type === 3) entry.row.edit_cos_text_ad = `${info.ladder_cos_ratio}%`;
            return;
        }
        entry.row.cos_ratio = { ...entry.row.cos_ratio, cos_ratio_type: info.cos_ratio_type, cos_ratio: value, ladder_cos_ratio: info.ladder_cos_ratio };
        delete entry.row.edit_cos_text;
        delete entry.row.edit_cos_text_ad;
    };

    function applyWrite(path, body) {
        const skip = state.write === 'ignored' ? () => true : state.write === 'partial' || state.write === 'partial-anon' ? (i) => i === 0 : () => false;
        if (path === '/pc/api/strategy/edit_all') {
            let done = 0;
            const info = body.cos_ratio_info;
            body.strategy_ids.forEach((id, i) => {
                const drawer = strategyEntry(id);
                if (drawer !== undefined) {
                    if (skip(i)) return;
                    done += 1;
                    applyStrategyCommission(drawer, body.cos_ratio, info);
                    return;
                }
                const r = byStrategy(id);
                if (!r || skip(i)) return;
                done += 1;
                if (!(state.delayDecrease && body.cos_ratio < r.cos_ratio)) {
                    r.cos_ratio = body.cos_ratio;
                    r.cos_info.cos_ratio = body.cos_ratio;
                }
                if (info.cos_ratio_type === 3) r.cos_info.cos_ratio_ad = info.ladder_cos_ratio;
            });
            return { success_num: state.write === 'ignored' ? body.strategy_ids.length : done };
        }
        if (path === '/pc/api/strategy/edit') {
            const entry = strategyEntry(body.strategy_id);
            if (entry !== undefined && !skip(0)) applyStrategyCommission(entry, body.cos_ratio, body.cos_ratio_info);
            return {};
        }
        if (path === '/pc/api/strategy/batchEditStrategyCosRatio') {
            body.edit_strategy_cos_ratio_input.forEach((x, i) => {
                const entry = strategyEntry(x.strategy_id);
                if (entry === undefined || skip(i)) return;
                applyStrategyCommission(entry, x.cos_ratio_info.cos_ratio, x.cos_ratio_info);
                // the drawer lists what is below the minimum: a strategy that reaches its threshold leaves the list
                const low = state.lowCos.find((l) => l.strategy_id === x.strategy_id);
                if (low !== undefined && entry.row.cos_ratio.cos_ratio >= (low.low_cos_info?.low_cos_limit ?? 0)) state.lowCos = state.lowCos.filter((l) => l !== low);
            });
            return {};
        }
        if (path === '/pc/api/promotion/batch_close') {
            body.promotion_ids.forEach((id, i) => { const r = byPromotion(id); if (r && !skip(i)) r.is_next_day_close = true; });
            return {};
        }
        if (path === '/pc/api/promotion/batch_open') {
            body.promotion_ids.forEach((id, i) => { const r = byPromotion(id); if (r && !skip(i) && r.status === 6) r.status = 2; });
            if (state.write === 'partial') return { fail_data: [{ promotion_id: body.promotion_ids[0], reason: '该商品暂不支持开启' }] };
            return state.write === 'partial-anon' ? { fail_data: [{ reason: '有商品暂不支持开启' }] } : {};
        }
        if (path === '/pc/api/promotion/open') {
            const r = byPromotion(body.promotion_id);
            if (state.openAnswer.status === 0 && r && !skip(0) && (r.status === 6 || r.status === 3)) r.status = 2;
            return { ...state.openAnswer };
        }
        if (path === '/pc/api/promotion/recover') {
            const r = byPromotion(body.promotion_id);
            if (r && !skip(0)) r.is_next_day_close = false;
            return {};
        }
        if (path === '/pc/api/promotion/del' || path === '/pc/api/promotion/batch_del') {
            const asked = path.endsWith('batch_del') ? body.promotion_ids : [body.promotion_id];
            const gone = new Set(asked.filter((id, i) => byPromotion(id) && !skip(i) && byPromotion(id).status !== 2));
            removeRows((r) => gone.has(r.promotion_id));
            return {};
        }
        if (path === '/pc/api/strategy/promotionCreate') {
            const asked = body.product_ids.split(',');
            const made = [];
            asked.forEach((id, i) => {
                if (!state.unpromoted.includes(id) || byProduct(id)) return;
                made.push(id);
                if (skip(i)) return;
                state.rows.push(noStrategyRow(nOf(id)));
                state.unpromoted = state.unpromoted.filter((x) => x !== id);
            });
            if (state.write === 'partial-anon') return { succ_product_ids: made.slice(1), error_result: [{ error_reason: '有商品状态异常' }] };
            return { succ_product_ids: state.write === 'partial' ? made.slice(1) : made };
        }
        if (path === '/pc/api/strategy/create') {
            const ids = body.product_ids.split(',');
            const errors = [];
            let ok = 0;
            ids.forEach((id, i) => {
                const r = byProduct(id);
                const eligible = r && (r.status === 2 || r.status === 3) && !r.strategy_id;
                if (!eligible) { errors.push({ product_id: id, error_msg: '该商品不能创建策略' }); return; }
                if ((state.write === 'partial' || state.write === 'partial-anon') && i === 0) { errors.push({ product_id: id, error_msg: '策略创建失败' }); return; }
                ok += 1;
                if (state.write === 'ignored') return;
                const n = nOf(id);
                const cos = body.all_kol_strategy.cos_ratio[i];
                r.strategy_id = strat(n);
                r.strategy_info = { kol_type: [1], all_strategy_id: strat(n), strategy_kol_num: 1, kol_infos: [] };
                r.cos_ratio = cos;
                r.cos_info = { ...r.cos_info, cos_ratio: cos, all_cos_ratio_type: body.all_kol_strategy.cos_ratio_info[i].cos_ratio_type };
                r.status = 2;
            });
            const named = state.write === 'partial-anon' ? errors.map(({ product_id, ...rest }) => rest) : errors;
            return { succ_product_count: ok, succ_strategy_count: ok, error_strategy: named };
        }
        if (path === '/pc/api/autolaunch/operateAutoLaunchConf') {
            if (body.operate === 2 && state.write !== 'ignored') state.autoLaunch.status = 2;
            return {};
        }
        if (path === '/api/shop/auto_recover/config') {
            if (state.write !== 'ignored') state.autoRecover.enabled = body.enabled;
            return { enabled: state.autoRecover.enabled };
        }
        if (path === '/pc/api/strategy/close' || path === '/pc/api/strategy/del') {
            const del = path.endsWith('/del');
            const errors = [];
            body.strategy_ids.split(',').forEach((id, i) => {
                const entry = strategyEntry(id);
                if (!offers(entry, del ? 5 : 1) || ((state.write === 'partial' || state.write === 'partial-anon') && i === 0)) {
                    errors.push(failure(entry, id, del ? '该策略不支持删除' : '该策略不支持关闭'));
                    return;
                }
                if (state.write === 'ignored') return;
                if (del) state.strategies = state.strategies.filter((e) => e !== entry);
                else entry.row.operations = [...entry.row.operations.filter((o) => o.type !== 1), { type: 2, is_grey: false, hover: '' }];
            });
            return { error_infos: state.write === 'partial-anon' ? errors.map(({ strategy_id, ...rest }) => rest) : errors };
        }
        if (path === '/api/promotion/productHighlights') {
            const r = byPromotion(body.promotion_id);
            if (r && state.write !== 'ignored') {
                const stored = state.normalizeHighlight ? state.normalizeHighlight(body.product_highlights ?? '', body.media_product_highlights ?? '') : { text: body.product_highlights ?? '', video: body.media_product_highlights ?? '' };
                r.text_high_light = stored.text;
                r.video_high_light = stored.video;
            }
            return {};
        }
        if (path === '/pc/api/risk_kol/operate') {
            // a GET that changes state: `body` is the query here. One product: product_id, promotion_id, open_status; several: operate_list_str (JSON) names them.
            const asked = body.operate_list_str === undefined ? [{ product_id: body.product_id, promotion_id: body.promotion_id }] : JSON.parse(body.operate_list_str);
            if (state.write === 'partial' || state.write === 'partial-anon') return { is_success: false };
            if (state.write !== 'ignored') {
                for (const a of asked) {
                    const r = state.rows.find((x) => x.product_id === a.product_id && x.promotion_id === a.promotion_id);
                    if (r) r.open_status = Number(body.open_status);
                }
            }
            return { is_success: true };
        }
        if (path === '/pc/api/strategy/recover') {
            const entry = strategyEntry(body.strategy_id);
            if (offers(entry, 2) && state.write !== 'ignored' && state.write !== 'partial' && state.write !== 'partial-anon') {
                entry.row.operations = [{ type: 1, is_grey: false, hover: '' }, ...entry.row.operations.filter((o) => o.type !== 2)];
            }
            return {};
        }
        throw new Error(`the fake platform has no write ${path}`);
    }

    state.handle = (payload) => {
        const url = new URL(payload.url);
        const path = url.pathname;
        state.log.push(`${payload.method} ${path}`);
        const replaced = state.override?.(payload, state);
        if (replaced !== undefined) return replaced;
        if (path === '/index/getUser') return answered(payload, envelope({ shop_id: state.shop, login_user_id: USER }));
        if (path === '/pc/api/autolaunch/getAutoLaunchConf') return answered(payload, { ...envelope(structuredClone(state.autoLaunch)), total: 0 });
        if (path === '/pc/api/strategy/navigation') return answered(payload, { ...envelope(structuredClone(state.navigation)), total: 0 });
        if (path === '/api/shop/auto_recover/config' && payload.method === 'GET') return answered(payload, envelope({ enabled: state.autoRecover.enabled }));
        if (path === '/pc/api/strategy/getStrategyList' && payload.method === 'GET') {
            state.strategyReads.push(Object.fromEntries(url.searchParams));
            const page = Number(url.searchParams.get('page'));
            const size = Number(url.searchParams.get('pageSize'));
            const mine = state.strategies.filter((e) => e.productId === url.searchParams.get('product_id')).map((e) => e.row);
            return answered(payload, { st: 0, code: 0, msg: '', data: mine.slice((page - 1) * size, page * size).map((r) => structuredClone(r)), total: mine.length, extra: { log_id: 'log-made-up', now: 1790000000 } });
        }
        if (path === '/pc/api/strategy/getShopLowCosStrategyList' && payload.method === 'GET') {
            state.lowCosReads.push(Object.fromEntries(url.searchParams));
            const page = Number(url.searchParams.get('page'));
            const size = Number(url.searchParams.get('pageSize'));
            return answered(payload, { st: 0, code: 0, msg: '', data: state.lowCos.slice((page - 1) * size, page * size).map((r) => structuredClone(r)), total: state.lowCos.length, extra: { log_id: 'log-made-up', now: 1790000000 } });
        }
        if (path === '/pc/api/promotion/getDeliveredProductList') {
            state.reads.push(Object.fromEntries(url.searchParams));
            if (state.drift) state.drift(state);
            const asked = url.searchParams.get('product_info').split(',').filter(Boolean);
            const size = Number(url.searchParams.get('pageSize'));
            const hit = state.filter && asked.length > 0 ? state.rows.filter((r) => asked.includes(r.product_id)) : state.rows;
            const data = hit.slice(0, size).map((r) => structuredClone(r));
            return answered(payload, { st: 0, code: 0, msg: '', data, total: hit.length, current: 1, page_size: size, extra: { log_id: 'log-made-up', now: 1790000000 } });
        }
        const isForm = String(payload.headers?.find?.(([k]) => String(k).toLowerCase() === 'content-type')?.[1] ?? '').includes('x-www-form-urlencoded');
        const body = payload.body === null || payload.body === undefined ? null : isForm ? Object.fromEntries(new URLSearchParams(payload.body)) : JSON.parse(payload.body);
        const riskWrite = payload.method === 'GET' && path === '/pc/api/risk_kol/operate';
        if (riskWrite || (payload.method === 'POST' && /^\/(pc\/api\/(strategy|promotion|autolaunch)|api\/shop\/auto_recover|api\/promotion\/productHighlights)/.test(path))) {
            const input = riskWrite ? Object.fromEntries(url.searchParams) : body;
            state.writes.push({ method: payload.method, path, body: riskWrite ? null : body, ...(riskWrite ? { query: input } : {}), headers: payload.headers });
            if (state.write === 'unsent') return { sent: false, error: 'could not create the request: Failed to execute open on XMLHttpRequest', iframeXhrNative: null };
            if (state.write === 'wall') return answered(payload, {}, { status: 429 });
            if (state.write === 'refuse') return answered(payload, { st: 2001, code: 2001, msg: `商品佣金设置失败 ${state.shop}`, data: {} });
            if (state.write === 'login') return answered(payload, { st: 10008, code: 10008, msg: '登录信息已失效，请重新登录', data: {} });
            const data = applyWrite(path, input);
            if (state.afterWrite) state.afterWrite(state, path, input);
            if (state.write === 'lost') throw Object.assign(new Error('the DevTools connection closed before Runtime.evaluate answered'), { code: 'CDP_CLOSED' });
            if (state.write === 'empty') return answered(payload, null, { text: '' });
            if (state.write === 'st') return answered(payload, { st: 2001, code: 0, msg: '', data });
            if (state.write === 'nocount' && (path === '/pc/api/strategy/edit_all' || riskWrite)) return answered(payload, envelope({}));
            if (state.write === 'overcount' && path === '/pc/api/strategy/edit_all') return answered(payload, envelope({ success_num: body.strategy_ids.length + 1 }));
            if (state.write === 'strange') return answered(payload, envelope({ ...data, error_list: [{ note: 'x' }] }));
            return answered(payload, envelope(data));
        }
        return answered(payload, { st: 999, code: 999, msg: `unexpected ${payload.method} ${path}`, data: null });
    };
    return state;
}

/** The debugging connection stand-in: only Runtime.evaluate of pageRequest matters, and its payload is read back out of the expression. */
function fakeConn(platform) {
    return {
        on: () => () => {},
        close() {},
        async send(method, params) {
            if (method !== 'Runtime.evaluate') return {};
            const at = params.expression.lastIndexOf('({"method":"');
            const payload = JSON.parse(params.expression.slice(at + 1, -1));
            return { result: { value: platform.handle(payload) } };
        },
    };
}

/** A makeTransport hook that hands out the real PageTransport over the fake connection and counts how many were made and closed. */
export function transportHook(platform) {
    const count = { made: 0, closed: 0, ledger: [] };
    const make = (site) => {
        count.made += 1;
        const t = new PageTransport({ site, endpoint: 'http://127.0.0.1:9', openIfMissing: false, ledger: (l) => count.ledger.push(l), note() {} });
        t.conn = fakeConn(platform);
        const close = t.close.bind(t);
        t.close = () => { count.closed += 1; close(); };
        return t;
    };
    return { count, make };
}

/** Run `dy buyin <name> …argv` through main() with the module under test; returns what the terminal saw and how many transports were made / closed. */
export async function run(name, module, argv, platform, { env = {}, noHook = false } = {}) {
    // The debugging endpoint is ALWAYS a closed port here: a run that reached for a browser would fail loudly and never touch a real one.
    const runEnv = { DY_CDP_ENDPOINT: 'http://127.0.0.1:9', ...env };
    const out = [];
    const err = [];
    const hook = transportHook(platform);
    // the read-backs that wait (a lagging table) wait through this recorded sleep, never a real one
    if (platform && typeof platform === 'object') platform.sleeps = platform.sleeps ?? [];
    const code = await main(['buyin', name, ...argv], {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: runEnv, commands: { buyin: { [name]: module } },
        ...(noHook ? {} : { makeTransport: hook.make }), sleep: async (ms) => { if (platform && typeof platform === 'object') platform.sleeps.push(ms); },
    });
    const text = out.join('');
    return {
        code, out: text, err: err.join(''), made: hook.count.made, closed: hook.count.closed, ledger: hook.count.ledger,
        json: () => JSON.parse(text), platform,
    };
}

export const item = (r, id) => r.json().items.find((it) => it.targetId === id);
/** The rows the fake holds, by product id (a copy). */
export const held = (platform, productId) => structuredClone(platform.rows.find((r) => r.product_id === productId));
export { answered as rawAnswer, envelope as rawEnvelope };
export const postCount = (platform) => platform.writes.length;
