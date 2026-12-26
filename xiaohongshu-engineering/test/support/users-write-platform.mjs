// A simulated 用户运营 platform for the operation-plan, fan-group-items and fan-group-write tests: the plan form's reads, the plan list, the 购物粉丝团's levels, tasks, activities and coupons,
// and the writes, applied to in-memory state the way the platform is believed to (create appends, edit replaces, end finishes, a switch flips).
// Every value is invented. The shapes are the ones seen live 2026-10-14 (the answers of the account's own reads) or, where nothing was seen, the page code's — the wire is snake_case for
// the fan group's calls (the page's request layer converts) and camelCase for the crm calls the page sends with transform:false.

import { HttpTransport } from '../../src/http.mjs';
import { NOW, session } from './http-harness.mjs';

export const LOST = Symbol('the answer is lost');
export const NOW_MS = NOW.getTime();
export const NOW_TS = Math.floor(NOW_MS / 1000);                 // 2026-10-08 14:35:50 Beijing
export const SELLER = Object.freeze({ seller_id: 'seller-sim-9001', seller_name: '模拟店铺名', sns_user_id: 'sns-sim-7', user_name: 'secret-user-name', email: 'secret@example.invalid' });
/** Values that must never appear in a result or a note. */
export const SECRETS = Object.freeze([SELLER.seller_id, SELLER.seller_name, SELLER.sns_user_id, SELLER.user_name, SELLER.email]);

const ok = (data) => ({ code: 0, success: true, msg: '成功', data });
const fail = (message, code = -1) => ({ code, success: false, msg: message, data: null });
const withResult = (data) => ({ ...data, result: { success: true, code: 0, message: 'success' } });
const noResult = (message) => ({ result: { success: false, code: 1, message } });

/** A crowd row as GET crm/crowd_v2 answers it (camelCase). */
export const crowdRow = (over = {}) => ({
    id: 48001, name: '模拟人群', custom: false, crowdDesc: '近30天支付过', baseCondition: '{"relation":"and","children":[{"k":7000033,"v":1,"o":"EQUAL"}]}', estimateCrowdCounts: 1200,
    crowdInsightStatus: 0, forbidOpReason: null, sellerId: SELLER.seller_id, ...over,
});

/** The plan list row, as the page's columns read it (camelCase). */
export const planRow = (over = {}) => ({
    id: 7001, name: 'xhs-test 旧计划', createdAt: NOW_MS - 86400000, sendTime: NOW_MS + 86400000, crowdDesc: '近30天支付过', contactTypes: [0], includeCoupon: false, couponCount: 0,
    estimateCount: 1200, actualCount: 0, status: 1, ...over,
});

export const TIERS = Object.freeze(Array.from({ length: 6 }, (_, i) => ({ tier: i + 1, name: `等级${i + 1}名`, honor: `h${i + 1}`, min_intimate: i * 1000 })));
export const TASKS = Object.freeze([
    { task_id: 1, task_name: '必选任务', status: 1, is_required: true, category: 'PURCHASE', is_init_task: true },
    { task_id: 8, task_name: '任务八', status: 0, is_required: false, category: 'PURCHASE' },
    { task_id: 9, task_name: '任务九', status: 0, is_required: false, category: 'INTERACTION' },
    { task_id: 10, task_name: '一次性任务', status: 0, is_required: false, category: 'INTERACTION' },
]);

const earlyRow = (id, name, startTs, endTs, itemIds, status = 'PENDING', level = '1') => ({
    rule_id: id, rule_name: name, claim_start_ts_second: startTs, claim_end_ts_second: endTs, benefit_config: JSON.stringify(itemIds), rule_status: status, from_level: level, to_level: level,
    create_time: NOW_TS - 100,
});
export const earlybirdRow = (over = {}) => ({ ...earlyRow('eb-0001', 'xhs-test 早鸟旧', NOW_TS + 86400, NOW_TS + 86400 * 8, ['item-a1'], 'PENDING', '1'), ...over });
export const discountRow = (over = {}) => ({
    rule_id: 'dc-0001', rule_name: 'xhs-test 折扣旧', claim_start_ts_second: NOW_TS + 86400, claim_end_ts_second: NOW_TS + 86400 * 31, rule_status: 'PENDING', create_time: NOW_TS - 100,
    exclusive_discount_benefit_config: {
        target_config: { target_scope: 'SELLER' }, steps: [{ min_level: 6, max_level: 10, benefit: 98 }],
    },
    ...over,
});
export const benefitRow = (over = {}) => ({
    benefit_rule_id: 'bf-0001', benefit_rule_type: 'JOINING_COUPON', benefit_rule_name: 'xhs-test 入团券旧', benefit_rule_status: 'VALID', claim_start_ts_second: NOW_TS - 86400,
    claim_end_ts_second: NOW_TS + 86400 * 29, threshold_amount_fen: 0, discount_amount_fen: 500, use_time_type: 2, valid_seconds_after_claim: 7 * 86400, total_stock: 100, claimed_amount: 3,
    auto_renew: false, auto_notify: true, support_auto_renew: true, support_auto_notify: true, create_time: NOW_TS - 86400, template_id: 'tpl-sim-1', ...over,
});

/** A coupon-template row (GET coupon/templates/v2) for the plan's coupon picker. */
export const couponTemplateRow = (over = {}) => ({
    basic_info: { template_id: 'c0ffee00c0ffee00c0ffee01', activity_name: 'xhs-test 券', display_status: 2, promotion_channel: 1001, claim_time_config: { claim_start_ts_second: NOW_TS - 100, claim_end_ts_second: NOW_TS + 86400 * 20 },
        use_time_config: { use_time_type: 1, use_start_ts_second: NOW_TS - 100, use_end_ts_second: NOW_TS + 86400 * 20 }, long_time_valid: false, auto_renew_open: false, auto_remind_open: true,
        seller_id: SELLER.seller_id },
    discount_info: { discount_type: 0, threshold_amount_fen: 10000, discount_amount_fen: 1000 },
    claim_limit: { claim_member_limit_type: 1, claim_amount_info: { claimed_amount: 3, day_stock: -1, total_stock: 500, user_claim_day_amount: -1, user_claim_total_amount: 1, user_has_valid_coupon_amount: -1 } },
    use_limit: { use_member_limit_type: 1 },
    create_info: { finish_ts_second: 0 },
    ...over,
});

/**
 * The platform. cfg (all optional):
 *   seller                the session's seller (default SELLER)             crowds {recommended, custom}     quota (number | 'none')    templates     plans    items {itemId: [skuId…]}
 *   events [uid]          coupons [couponTemplateRow]                        segments (number | null)         say {answer for the write}  lose   ignoreWrite   answerNoRow
 *   crowdCount / planCount  the total the platform claims (to make a list that cannot be read whole)
 *   fan: { canDisplay, opened, displayMessage, tiers, groupName, remain, tasks, early, discount, benefits, picker: [{item_id, can_show, total_stock, msg}], pickerCanDisplay,
 *          earlyTotal / discountTotal / benefitTotal / pickerTotal / exclusiveTotal: the total the platform claims (a list that cannot be read whole) }
 */
export function usersPlatform(cfg = {}) {
    const fan = {
        canDisplay: true, opened: true, tiers: TIERS.map((t) => ({ ...t })), groupName: '模拟粉丝团', remain: 3, tasks: TASKS.map((t) => ({ ...t })), early: [], discount: [], benefits: [],
        picker: [{ item_id: 'item-a1', name: '商品甲', can_show: true, total_stock: 50 }, { item_id: 'item-a2', name: '商品乙', can_show: true, total_stock: 10 }, { item_id: 'item-sold', name: '商品丙', can_show: false, total_stock: 0, msg: '商品已售罄，无法选择' }, { item_id: 'item-a3', name: '商品丁', can_show: true, total_stock: 0 }],
        itemsOfDiscount: {}, ...structuredClone(cfg.fan ?? {}),      // the platform edits its own copy: a cfg reused for a second run must start from what it was
    };
    const st = {
        seller: cfg.seller ?? SELLER,
        crowds: { recommended: [crowdRow()], custom: [], ...cfg.crowds },
        quota: cfg.quota ?? 5,
        templates: cfg.templates ?? [{ id: 5001, name: '模板', content: '【小红书】「模拟」好物 $shortLink$ 拒收请回复R', status: 1, custom: true }],
        plans: (cfg.plans ?? []).map((p) => ({ ...p })),
        items: cfg.items ?? { 'item-p1': ['sku-p1a', 'sku-p1b'] },
        events: cfg.events ?? ['evt-sim-1'],
        coupons: cfg.coupons ?? [couponTemplateRow()],
        fan,
        writes: [], reads: [], created: 0,
    };
    const answerWrite = () => {
        if (cfg.say) return cfg.say;
        if (cfg.lose) return LOST;
        return null;
    };
    const page = (list, q) => {
        const size = Number(q.pageSize ?? q.page_size ?? q.size ?? 10);
        const no = Number(q.pageNo ?? q.page_no ?? q.page ?? q.current_page ?? 1);
        return list.slice((no - 1) * size, no * size);
    };
    const handler = (r) => {
        const path = r.pathname;
        const body = r.body ?? {};
        const rec = { method: r.method, path, query: r.query, body };
        // ── plans ──
        if (r.method === 'GET' && path === '/api/edith/seller/info/v2') return ok({ ...st.seller });
        if (r.method === 'GET' && path === '/api/edith/crm/crowd_v2') {
            const list = r.query.custom === 'true' ? st.crowds.custom : st.crowds.recommended;
            return ok({ recCrowdInfoList: page(list, { ...r.query, pageSize: r.query.pageSize, pageNo: r.query.pageNo }), count: cfg.crowdCount ?? list.length });
        }
        if (r.method === 'GET' && path === '/api/edith/crm/activity_remaining_count') {
            st.reads.push(rec);
            if (st.quota === 'none') return ok({ data: [] });
            return ok({ data: [{ contactType: 0, remainingCount: st.quota }] });
        }
        if (r.method === 'GET' && path === '/api/edith/crm/sms_template') return ok({ smsTemplates: page(st.templates, r.query), count: st.templates.length });
        if (r.method === 'POST' && path === '/api/edith/product/get_skus_by_item_ids') {
            const map = {};
            for (const id of body.itemIds) if (st.items[id]) map[id] = st.items[id].map((skuId) => ({ skuId, deleted: false }));
            return { code: 200, success: true, msg: 'ok', data: { skusMap: map } };
        }
        if (r.method === 'GET' && path === '/api/edith/crm/get_vendor_events_serverless') return ok(st.events.map((uid) => ({ name: `活动${uid}`, uid, image: 'https://example.invalid/i.png', version: 1 })));
        if (r.method === 'GET' && path === '/api/edith/coupon/templates/v2') {
            const ids = r.query.template_ids ? r.query.template_ids.split(',') : null;
            const rows = ids ? st.coupons.filter((c) => ids.includes(c.basic_info.template_id)) : st.coupons;
            return ok({ templates: rows, total_count: rows.length });
        }
        if (r.method === 'GET' && path === '/api/edith/crm/activity') {
            return ok({ totalCount: cfg.planCount ?? st.plans.length, data: page(st.plans, { page: r.query.page, size: r.query.size }) });
        }
        if (r.method === 'POST' && path === '/api/edith/crm/sms_message_count') {
            st.reads.push(rec);
            if (cfg.segments === null) return ok({});
            return ok({ count: cfg.segments ?? 1 });
        }
        if (r.method === 'POST' && path === '/api/edith/crm/activity') {
            st.writes.push(rec);
            const a = answerWrite();
            if (a) return a;
            st.created += 1;
            if (!cfg.ignoreWrite) {
                const id = 9000 + st.created;
                st.plans.unshift({
                    id, name: body.name, createdAt: NOW_MS, sendTime: body.sendTime, crowdDesc: '近30天支付过', contactTypes: body.contactTypes, includeCoupon: body.includeCoupon,
                    couponCount: 0, estimateCount: cfg.rowEstimate ?? body.estimateCount, actualCount: 0, status: cfg.rowStatus ?? 1,
                });
                if (cfg.twinRow) st.plans.unshift({ ...st.plans[0], id: id + 100 });
            }
            return ok({});
        }
        if (r.method === 'PUT' && path === '/api/edith/crm/activity_cancel') {
            st.writes.push(rec);
            const a = answerWrite();
            if (a) return a;
            const row = st.plans.find((p) => String(p.id) === r.query.activityId);
            if (!row) return fail('计划不存在');
            if (!cfg.ignoreWrite) row.status = 7;
            return ok({});
        }
        // ── 购物粉丝团 ──
        if (r.method === 'POST' && path === '/api/edith/display') {
            st.reads.push(rec);
            return ok({ can_display: fan.canDisplay, result: { success: true, code: 0, message: fan.displayMessage ?? '' }, extra_info: '[98,95,92]' });
        }
        if (r.method === 'POST' && path === '/api/edith/v1/fans_group/benefit/display') {
            return ok(withResult({ can_display: fan.canDisplay, can_apply_break_circle_activity: false, can_display_break_circle_activity_info: false, is_activity_signed_up_not_started: false }));
        }
        if (r.method === 'POST' && path === '/api/edith/shopping_fans_group/switch_type') {
            if (body.is_query !== true) throw new Error('switch_type was sent without is_query: true');
            return ok(withResult({ has_switch_new_fans_group: fan.opened }));
        }
        if (r.method === 'POST' && path === '/api/edith/shopping_fans_group/tier/list') {
            return ok(withResult({ tier_list: fan.tiers, shopping_fans_group_name: fan.groupName, remain_update_num: fan.remain }));
        }
        if (r.method === 'POST' && path === '/api/edith/shopping_fans_group/task/list') return ok(withResult({ task_list: fan.tasks }));
        if (r.method === 'POST' && path === '/api/edith/earlybird/query') {
            const isEarly = body.rule_type === 'EARLY_BIRD_ACTIVITY';
            const list = (isEarly ? fan.early : fan.discount).filter((x) => (body.rule_name ? x.rule_name.includes(body.rule_name) : true));
            const rows = page(list, body);
            const total = (isEarly ? fan.earlyTotal : fan.discountTotal) ?? list.length;
            return ok(withResult({ current_page: body.current_page, page_size: body.page_size, total_count: total, ...(total === 0 ? {} : { benefit_rule_item_list: rows }) }));
        }
        if (r.method === 'POST' && path === '/api/edith/earlybird/get') {
            const list = body.rule_type === 'EARLY_BIRD_ACTIVITY' ? fan.early : fan.discount;
            const row = list.find((x) => x.rule_id === body.benefit_rule_id);
            if (!row) return ok(noResult('查询规则不存在'));
            return ok(withResult({ benefit_rule_item: row }));
        }
        if (r.method === 'POST' && (path === '/api/edith/earlybird/product/list' || path === '/api/edith/product/query')) {
            st.reads.push(rec);
            const kw = body.keywords;
            const list = fan.picker.filter((x) => (kw ? x.name.includes(kw) : true));
            const rows = page(list, body);
            const key = path.endsWith('/product/list') ? 'early_bird_info_item_list' : 'product_info_item_list';
            const total = fan.pickerTotal ?? list.length;
            return ok(withResult({ current_page: body.current_page, page_size: body.page_size, total_count: total, ...(total === 0 ? {} : { [key]: rows }) }));
        }
        if (r.method === 'POST' && path === '/api/edith/exclusive/product/list') {
            const ids = fan.itemsOfDiscount[body.benefit_rule_id] ?? [];
            const total = fan.exclusiveTotal ?? ids.length;
            return ok(withResult({ total_count: total, ...(total === 0 ? {} : { exclusive_discount_info_item_list: ids.map((item_id) => ({ item_id })) }) }));
        }
        if (r.method === 'POST' && path === '/api/edith/earlybird/upsert') {
            st.writes.push(rec);
            const a = answerWrite();
            if (a) return a;
            if (cfg.failRow) return ok(noResult(cfg.failRow));
            const isEarly = body.rule_type === 'EARLY_BIRD_ACTIVITY';
            const list = isEarly ? fan.early : fan.discount;
            const id = body.benefit_rule_id ?? `rule-${list.length + 1}-sim`;
            let row;
            if (isEarly) {
                row = earlyRow(id, body.benefit_name, body.claim_start_ts_second, body.claim_end_ts_second, JSON.parse(body.benefit_config), body.claim_start_ts_second > NOW_TS ? 'PENDING' : 'VALID', body.to_level);
            } else {
                row = {
                    rule_id: id, rule_name: body.benefit_name, claim_start_ts_second: body.claim_start_ts_second, claim_end_ts_second: body.claim_end_ts_second,
                    rule_status: body.claim_start_ts_second > NOW_TS ? 'PENDING' : 'VALID', create_time: NOW_TS,
                    exclusive_discount_benefit_config: {
                        target_config: { target_scope: body.exclusive_discount_benefit_config.target_config.target_scope, item_size: (body.exclusive_discount_benefit_config.target_config.item_ids ?? []).length },
                        ...(body.exclusive_discount_benefit_config.purchase_limit ? { purchase_limit: body.exclusive_discount_benefit_config.purchase_limit } : {}),
                        steps: body.exclusive_discount_benefit_config.steps,
                    },
                };
                fan.itemsOfDiscount[id] = body.exclusive_discount_benefit_config.target_config.item_ids ?? [];
            }
            if (!cfg.ignoreWrite) {
                const at = list.findIndex((x) => x.rule_id === id);
                if (at >= 0) list[at] = row; else list.unshift(row);
            }
            return ok(withResult({}));
        }
        if (r.method === 'POST' && path === '/api/edith/earlybird/invalid') {
            st.writes.push(rec);
            const a = answerWrite();
            if (a) return a;
            if (cfg.failRow) return ok(noResult(cfg.failRow));
            const list = body.rule_type === 'EARLY_BIRD_ACTIVITY' ? fan.early : fan.discount;
            const row = list.find((x) => x.rule_id === body.benefit_rule_id);
            if (row && !cfg.ignoreWrite) row.rule_status = 'INVALID';
            return ok(withResult({}));
        }
        if (r.method === 'POST' && path === '/api/edith/v1/fans_group/benefit/list') {
            const list = fan.benefits.filter((x) => (body.benefit_rule_type ? x.benefit_rule_type === body.benefit_rule_type : true));
            const rows = page(list, body);
            const total = fan.benefitTotal ?? list.length;
            return ok(withResult({ current_page: body.current_page, page_size: body.page_size, total_count: total, ...(total === 0 ? {} : { benefit_list: rows }) }));
        }
        if (r.method === 'POST' && path === '/api/edith/v1/fans_group/benefit/create') {
            st.writes.push(rec);
            const a = answerWrite();
            if (a) return a;
            if (cfg.failRow) return ok(noResult(cfg.failRow));
            if (!cfg.ignoreWrite) {
                st.created += 1;
                fan.benefits.unshift({
                    benefit_rule_id: `bf-new-${st.created}`, benefit_rule_type: body.benefit_rule_type, benefit_rule_name: body.benefit_name, benefit_rule_status: body.claim_start_ts_second > NOW_TS ? 'PENDING' : 'VALID',
                    claim_start_ts_second: body.claim_start_ts_second, claim_end_ts_second: body.claim_end_ts_second, threshold_amount_fen: body.threshold_amount_fen,
                    discount_amount_fen: body.discount_amount_fen, use_time_type: body.use_time_type, valid_seconds_after_claim: body.valid_seconds_after_claim,
                    use_start_ts_second: body.use_start_ts_second, use_end_ts_second: body.use_end_ts_second, total_stock: body.total_stock, claimed_amount: 0,
                    auto_renew: cfg.keepRenew === false ? false : body.auto_renew, auto_notify: body.auto_notify, support_auto_renew: true, support_auto_notify: true,
                    from_level: body.from_level, to_level: body.to_level, create_time: NOW_TS,
                });
                if (body.benefit_rule_type === 'JOINING_COUPON') fan.opened = true;
            }
            return ok(withResult({}));
        }
        if (r.method === 'POST' && path === '/api/edith/v1/fans_group/benefit/invalid') {
            st.writes.push(rec);
            const a = answerWrite();
            if (a) return a;
            if (cfg.failRow) return ok(noResult(cfg.failRow));
            const row = fan.benefits.find((x) => x.benefit_rule_id === body.benefit_rule_id);
            if (row && !cfg.ignoreWrite) row.benefit_rule_status = 'INVALID';
            return ok(withResult({}));
        }
        if (r.method === 'POST' && (path === '/api/edith/fans_group/benefit/ability/open' || path === '/api/edith/fans_group/benefit/ability/close')) {
            st.writes.push(rec);
            const a = answerWrite();
            if (a) return a;
            if (cfg.failRow) return ok(noResult(cfg.failRow));
            const row = fan.benefits.find((x) => x.benefit_rule_id === body.benefit_rule_id);
            const on = path.endsWith('/open');
            if (row && !cfg.ignoreWrite) row[body.ability_type === 'AUTO_RENEW' ? 'auto_renew' : 'auto_notify'] = on;
            return ok(withResult({}));
        }
        if (r.method === 'POST' && path === '/api/edith/shopping_fans_group/tier/update') {
            st.writes.push(rec);
            const a = answerWrite();
            if (a) return a;
            if (cfg.failRow) return ok(noResult(cfg.failRow));
            if (!cfg.ignoreWrite) {
                for (const t of body.tier_list) { const row = fan.tiers.find((x) => x.tier === t.tier); if (row) row.name = t.name; }
                fan.groupName = body.shopping_fans_group_name;
                fan.remain -= 1;
            }
            return ok(withResult({}));
        }
        if (r.method === 'POST' && (path === '/api/edith/shopping_fans_group/task/user/create' || path === '/api/edith/shopping_fans_group/task/user/delete')) {
            st.writes.push(rec);
            const a = answerWrite();
            if (a) return a;
            if (cfg.failRow) return ok(noResult(cfg.failRow));
            const row = fan.tasks.find((x) => x.task_id === body.task_id);
            if (row && !cfg.ignoreWrite) row.status = path.endsWith('/create') ? 1 : 0;
            return ok(withResult({}));
        }
        throw new Error(`unexpected request ${r.method} ${path}`);
    };
    return { st, handler };
}

/** The harness of test/support/http-harness.mjs with LOST (the connection drops after the request is sent). */
export function usersHarness(handler) {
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

/** `cmd.run(opts)` against a platform: { out, r, h, st, it }. */
export async function runUsers(cmd, opts, cfg = {}) {
    const p = usersPlatform(cfg);
    const h = usersHarness(p.handler);
    const out = await cmd.run(opts, h.ctx);
    return { out, r: out.result, h, st: p.st, it: out.result.items?.[0] };
}

/** The requests of a run as "METHOD path-after-/api/edith/" in order. */
export const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace('/api/edith/', '')}`);
