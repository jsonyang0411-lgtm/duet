// A simulated 券 platform for the coupon-end / coupon-edit / coupon-create tests: the template list (GET coupon/templates/v2 by template_ids or activity_name), the channel catalog, the
// page validators' reads, the 商品管理 list, and the three writes, applied to an in-memory row set the way the platform is believed to (create appends, edit replaces the terms, end finishes).
// Every value is invented. The shapes are the ones seen live for the list rows (the 券管理 captures) and the page code's for the validators' answers.

import { HttpTransport } from '../../src/http.mjs';
import { claimTimeOption } from '../../src/ark/coupon-write.mjs';
import { NOW, session } from './http-harness.mjs';

export const LOST = Symbol('the answer is lost');
export const ts = (text) => claimTimeOption('t', text);
export const NOW_TS = Math.floor(NOW.getTime() / 1000);     // 2026-10-08 14:35:50 Beijing
export const TID = 'c0ffee00c0ffee00c0ffee01';
export const NEW_ID = 'c0ffee00c0ffee00c0ffee99';
export const OTHER_ID = 'c0ffee00c0ffee00c0ffee02';
export const P = '/api/edith/coupon';

export const CATALOG = Object.freeze([{
    title: '店铺券', description: '',
    indicators: [
        { promotion_channel: 1001, promotion_channel_name: '全网自动推广券', enable: true, types: [0, 1], promotion_channel_type: 1 },
        { promotion_channel: 48, promotion_channel_name: '店铺新客券', enable: true, types: [0], promotion_channel_type: 0 },
        { promotion_channel: 39, promotion_channel_name: '购物车惊喜券', enable: true, types: [0, 1], promotion_channel_type: 0 },
        { promotion_channel: 42, promotion_channel_name: '复购券', enable: true, types: [0, 1], promotion_channel_type: 0, audience_options: [] },
        { promotion_channel: 100, promotion_channel_name: '定向人群优惠券', enable: true, types: [0, 1], promotion_channel_type: 0 },
        { promotion_channel: 11, promotion_channel_name: '直播间专享券', enable: true, types: [0, 1], promotion_channel_type: 1 },
        { promotion_channel: 20, promotion_channel_name: '粉丝专享券', enable: true, types: [0], promotion_channel_type: 0 },
        { promotion_channel: 25, promotion_channel_name: '店铺CRM', enable: true, types: [0, 1], promotion_channel_type: 1 },
        { promotion_channel: 67, promotion_channel_name: '店播新人券', enable: true, types: [0, 1], promotion_channel_type: 0 },
        { promotion_channel: 69, promotion_channel_name: '群聊专享券', enable: true, types: [0, 1], promotion_channel_type: 1 },
        { promotion_channel: 26, promotion_channel_name: '客服发券', enable: true, types: [0, 1], promotion_channel_type: 1 },
        { promotion_channel: 77, promotion_channel_name: '商家私域券', enable: false, types: [0, 1], promotion_channel_type: 0 },
    ],
}]);

const merge = (a, b) => {
    if (b === undefined) return a;
    if (a === null || typeof a !== 'object' || Array.isArray(a) || b === null || typeof b !== 'object' || Array.isArray(b)) return b;
    const out = { ...a };
    for (const [k, v] of Object.entries(b)) out[k] = merge(a[k], v);
    return out;
};

/** A list row in the shape the 券管理 list answers (wire snake_case); `over` is merged into it. All values are invented. */
export function row(over = {}) {
    const start = ts('2026-10-10 00:00:00');
    return merge({
        basic_info: {
            template_id: TID, template_name: 'xhs-test 券面', activity_name: 'xhs-test 满100减10', coupon_type: 1, display_status: 1, promotion_channel: 1001, promotion_channel_name: '全网自动推广券',
            claim_time_config: { claim_start_ts_second: start, claim_end_ts_second: start + 30 * 86400 },
            use_time_config: { use_time_type: 1, use_start_ts_second: start, use_end_ts_second: start + 30 * 86400, valid_seconds_after_claim: 0 },
            long_time_valid: false, auto_renew_open: false, auto_remind_open: true, support_auto_renew: true, support_auto_remind: true, support_edit_item_limit: true,
            item_id: '', seller_id: 'SELLER-SECRET-1', sender_id: '', descriptions: ['d1', 'd2'], jump_url: 'https://example.invalid/jump',
        },
        discount_info: { discount_type: 0, threshold_amount_fen: 10000, discount_amount_fen: 1000, cost_bearer: 1, platform_bear_cost_ratio: 0 },
        claim_limit: {
            claim_member_limit_type: 1,
            claim_amount_info: { claimed_amount: 0, day_stock: -1, total_stock: 1000, user_claim_day_amount: -1, user_claim_total_amount: 1, user_has_valid_coupon_amount: -1 },
        },
        use_limit: { use_member_limit_type: 1, product_use_limit: { seller_id: 'SELLER-SECRET-1' } },
        create_info: {
            create_path: 1, create_ts_second: NOW_TS - 100, creator_id: 'CREATOR-SECRET-1', creator_name: 'Creator Secret Name', department_id: 7,
            finish_operator_id: '', finish_operator_name: '', finish_ts_second: 0, update_ts_second: NOW_TS - 100, high_risk: false,
        },
        defined_extra_info: { auto_renewal: false },
    }, over);
}

/** The row a body makes (the platform's side of create and edit, as far as it is known: the terms the body names; the rest default). */
export function rowFromBody(body, id, over = {}) {
    const gd = body.grads_discount;
    const u = body.use_time_config ?? { use_time_type: 1 };
    const a = body.amount_config;
    const m = body.user_member_limit ?? {};
    const claimStart = body.claim_time_config.claim_start_ts_second;
    return merge(row({
        basic_info: {
            template_id: id, activity_name: body.essential_info.activity_name, promotion_channel: body.essential_info.promotion_channel,
            display_status: claimStart > NOW_TS ? 1 : 2,
            claim_time_config: { claim_start_ts_second: claimStart, claim_end_ts_second: body.claim_time_config.claim_end_ts_second },
            use_time_config: {
                use_time_type: u.use_time_type, use_start_ts_second: u.use_start_ts_second ?? 0, use_end_ts_second: u.use_end_ts_second ?? 0, valid_seconds_after_claim: u.valid_seconds_after_claim ?? 0,
            },
            long_time_valid: body.advanced_config.long_time_valid, auto_renew_open: body.advanced_config.auto_renewal, auto_remind_open: body.advanced_config.auto_remind_open,
        },
        discount_info: gd.discount_type === 0
            ? { discount_type: 0, threshold_amount_fen: gd.discount_moneys[0].threshold_amount_fen, discount_amount_fen: gd.discount_moneys[0].discount_amount_fen }
            : { discount_type: 1, threshold_amount_fen: gd.discount_rates[0].threshold_amount_fen, discount_rate: gd.discount_rates[0].discount_rate, max_discount_amount_fen: gd.discount_rates[0].max_discount_amount_fen },
        claim_limit: {
            claim_member_limit_type: m.claim_member_limit_type ?? 1,
            claim_amount_info: {
                day_stock: a.day_stock ?? -1, total_stock: a.total_stock, user_claim_day_amount: a.user_claim_day_amount, user_claim_total_amount: a.user_claim_total_amount,
                user_has_valid_coupon_amount: a.user_has_valid_coupon_amount,
            },
        },
        use_limit: { use_member_limit_type: m.use_member_limit_type ?? 1 },
        defined_extra_info: { auto_renewal: body.advanced_config.auto_renewal, ...(body.user_limit ? { crowd_infos: [{ crowd_id: body.user_limit.crow_ids[0] }] } : {}) },
    }), over);
}

const okBody = (data) => ({ code: 0, success: true, msg: '成功', data });
const noBody = (message, code = -1) => ({ code, success: false, msg: message, data: null });

/**
 * The platform. cfg:
 *   rows        initial rows (list of rows)            lag N      the first N reads of a row after a write show the old one
 *   catalog     the channel catalog                    minDiscount   the 店铺新客券 floor (分)    newcomer   the covering 店铺新客券 or null    fansZero / fansOne   the fans coupon of the two reads
 *   items       the seller's item ids                   ignoreWrite   answer ok and change nothing   say   the write answer to give instead   answerNoId   create answers ok with no template_ids
 *   extraIds    create answers more than one id        related   a related_template_res_info to answer   ignoreIdFilter   the list ignores template_ids
 *   defaultMember   the member limit type a create with {} reads back as
 *   vanishAfterWrite   the template is gone from the list after an edit / end (the read-back finds nothing)    finishTs   the finish time an end stamps (default: now)
 *   totalOff   the list's total_count is off by this much    strayItem   the 商品管理 list answers one more item than was asked for
 * The template list is paged the way the platform pages it: `page` (from 1) and `page_size` of the query slice the rows, total_count is the whole.
 */
export function couponPlatform(cfg = {}) {
    const st = {
        rows: new Map((cfg.rows ?? []).map((r) => [r.basic_info.template_id, structuredClone(r)])),
        old: new Map(), stale: 0, writes: [], reads: [], created: 0,
    };
    const shown = (id) => (st.stale > 0 && st.old.has(id) ? st.old.get(id) : st.rows.get(id));
    const handler = (r) => {
        const path = r.pathname;
        const tail = path.startsWith(`${P}/templates/`) ? path.slice(`${P}/templates/`.length) : null;
        if (r.method === 'GET' && path === `${P}/templates/v2`) {
            st.reads.push({ path, query: r.query });
            const asked = r.query.template_ids ? r.query.template_ids.split(',') : null;
            let list = [...st.rows.keys()].map(shown);
            if (st.stale > 0) st.stale -= 1;
            if (asked && !cfg.ignoreIdFilter) list = list.filter((x) => asked.includes(x.basic_info.template_id));
            if (r.query.activity_name) list = list.filter((x) => x.basic_info.activity_name.toLowerCase().includes(r.query.activity_name.toLowerCase()));
            const total = list.length;
            const size = Number(r.query.page_size ?? 0);
            if (size > 0) list = list.slice((Number(r.query.page ?? 1) - 1) * size, Number(r.query.page ?? 1) * size);
            return okBody({ templates: list, total_count: total + (cfg.totalOff ?? 0) });
        }
        if (r.method === 'GET' && path === `${P}/promotion_channels`) return okBody({ groups: cfg.catalog ?? CATALOG });
        if (r.method === 'GET' && path === `${P}/newcomer/min_discount`) return okBody(cfg.minDiscountShape ?? { min_discount: cfg.minDiscount ?? 200 });
        if (r.method === 'GET' && path === `${P}/newcomer/template`) { st.reads.push({ path, query: r.query }); return okBody(cfg.newcomerShape ?? { template: cfg.newcomer ?? null }); }
        if (r.method === 'GET' && path === `${P}/auto/min_discount_fans_exclusive`) {
            st.reads.push({ path, query: r.query });
            return okBody(cfg.autoShape ?? { template: (r.query.threshold_amount_fen === '0' ? cfg.fansZero : cfg.fansOne) ?? null });
        }
        if (r.method === 'GET' && tail && tail.endsWith('/item_infos')) {
            const id = tail.slice(0, -'/item_infos'.length);
            return okBody({ item_infos: (st.rows.get(id)?.items ?? cfg.coveredItems ?? []).map((item_id) => ({ item_id, item_name: 'item name', min_price: 100, max_price: 200, total_stock: 5 })) });
        }
        if (r.method === 'POST' && path === '/api/edith/product/search_item_v2') {
            const ids = r.body.search_filter.item_ids ?? [];
            const have = ids.filter((id) => (cfg.items ?? ids).includes(id));
            const shown = cfg.strayItem ? [...have, 'item-stray-9'] : have;
            return { code: 200, success: true, msg: 'ok', data: { total: shown.length, items: shown.map((item_id) => ({ item_id })), item_ids: shown } };
        }
        if (r.method === 'POST' && path === `${P}/templates/v2`) {
            st.writes.push({ method: r.method, path, body: r.body });
            if (cfg.say) return cfg.say;
            if (cfg.lose) return LOST;
            st.created += 1;
            const id = NEW_ID;
            if (!cfg.ignoreWrite) {
                const made = rowFromBody(r.body, id, cfg.defaultMember !== undefined ? { claim_limit: { claim_member_limit_type: cfg.defaultMember }, use_limit: { use_member_limit_type: cfg.defaultMember } } : {});
                if (r.body.item_limit?.allowed_item_ids) made.items = r.body.item_limit.allowed_item_ids;
                st.rows.set(id, made);
            }
            if (cfg.answerNoId) return okBody({});
            return okBody({ template_ids: [id, ...(cfg.extraIds ?? [])], ...(cfg.related ? { related_template_res_info: cfg.related } : {}) });
        }
        if (r.method === 'PUT' && path === `${P}/templates/edit`) {
            st.writes.push({ method: r.method, path, body: r.body });
            if (cfg.say) return cfg.say;
            if (cfg.lose) return LOST;
            const id = r.body.essential_info.template_id;
            const was = st.rows.get(id);
            if (!was) return noBody('模板不存在');
            if (!cfg.ignoreWrite) {
                st.old.set(id, structuredClone(was));
                st.stale = cfg.lag ?? 0;
                const made = rowFromBody(r.body, id, { basic_info: { display_status: was.basic_info.display_status }, create_info: was.create_info });
                made.basic_info.template_name = was.basic_info.template_name;
                st.rows.set(id, made);
                if (cfg.vanishAfterWrite) st.rows.delete(id);
            }
            return okBody({});
        }
        if (r.method === 'DELETE' && tail && !tail.includes('/')) {
            st.writes.push({ method: r.method, path, body: r.body, search: r.search });
            if (cfg.say) return cfg.say;
            if (cfg.lose) return LOST;
            const was = st.rows.get(tail);
            if (!was) return noBody('模板不存在');
            if (!cfg.ignoreWrite) {
                st.old.set(tail, structuredClone(was));
                st.stale = cfg.lag ?? 0;
                const done = structuredClone(was);
                done.basic_info.display_status = 3;
                done.create_info.finish_ts_second = cfg.finishTs ?? NOW_TS;
                st.rows.set(tail, done);
                if (cfg.vanishAfterWrite) st.rows.delete(tail);
            }
            return okBody({});
        }
        throw new Error(`unexpected request ${r.method} ${path}`);
    };
    return { st, handler };
}

/** The harness of test/support/http-harness.mjs with one more answer: LOST (the connection drops after the request is sent). */
export function couponHarness(handler) {
    const seen = [];
    const notes = [];
    const sleeps = [];
    const ctx = {
        env: {}, now: () => NOW, note: (m) => notes.push(m), sleep: async (ms) => { sleeps.push(ms); },
        transportFactory: () => new HttpTransport({
            session, note: () => {},
            send: async (r) => {
                const u = new URL(r.url);
                const entry = { method: r.method, pathname: u.pathname, search: u.search, rawBody: r.body ?? null, headers: r.headers, body: r.body ? JSON.parse(r.body) : null, query: Object.fromEntries(u.searchParams) };
                seen.push(entry);
                const out = handler(entry);
                if (out === LOST) return { error: 'ECONNRESET' };
                return { statusCode: 200, headers: {}, body: JSON.stringify(out) };
            },
        }),
    };
    return { ctx, seen, notes, sleeps };
}

/** `cmd.run(opts)` against a platform: { out, r, h, st } with r the result. */
export async function runCoupon(cmd, opts, cfg = {}) {
    const p = couponPlatform(cfg);
    const h = couponHarness(p.handler);
    const out = await cmd.run(opts, h.ctx);
    return { out, r: out.result, h, st: p.st, it: out.result.items?.[0] };
}

/** The requests of a run as "METHOD path-after-/api/edith/" in order. */
export const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace('/api/edith/', '')}`);
