// A simulated 买手合作 → 定向计划 platform for the command tests: the plan group list, header, item rows, task, buyers, picker and the account's commission rule — in the shapes read
// live on 2026-10-16 (values invented) — and the four writes (create, update_group, batch_create_plan, batch_update_plan) with the behaviours a test switches on: a task that stays
// running, part done, failed; a write the platform silently ignores; a rate it keeps at the old value; a read that lags; an answer with no task id; a refusal.

import { ok } from './http-harness.mjs';

export const id24 = (prefix, n) => `${prefix}${String(n).padStart(23, '0')}`;
export const B1 = id24('b', 1);
export const B2 = id24('b', 2);
export const B3 = id24('b', 3);
export const I1 = id24('i', 1);
export const I2 = id24('i', 2);
export const I3 = id24('i', 3);
export const G1 = id24('g', 1);
export const SELLER = 'SELLER-MARKER-0000000';
export const NICK = 'NICK-MARKER';
export const AVATAR = 'https://avatar.invalid/x.png';
export const LONG = 32503651200000;
/** The clock of the test harness (test/support/http-harness.mjs NOW): a plan that starts after it is 待开始, otherwise 推广中. */
const SIM_NOW = Date.parse('2026-10-08T06:35:50Z');
const clone = (v) => JSON.parse(JSON.stringify(v));

export const WRITE_PATHS = [
    '/api/edith/distribution/plans/create_group_with_plan', '/api/edith/distribution/plans/update_group',
    '/app_api/edith/distribution/plans/batch_create_plan', '/app_api/edith/distribution/plans/batch_update_plan',
];

/** A group as the simulator keeps it. */
export const group = (over = {}) => ({
    group_id: G1, name: '计划甲', status: 2, start_time: Date.parse('2026-10-01T09:00:00+08:00'), end_time: LONG, buyer_ids: [B1], plans: [
        { plan_id: id24('p', 1), item_id: I1, rate_bp: 1250, status: 2 }, { plan_id: id24('p', 2), item_id: I2, rate_bp: 800, status: 2 },
    ], ...over,
});

const live = (g) => g.plans.filter((p) => p.status !== 4);
const buyerObj = (id) => ({ user_id: id, nick_name: `${NICK}-${id.slice(-3)}`, avatar: AVATAR });
const listRow = (g) => ({
    all_item_num: live(g).length, group_id: g.group_id, name: g.name, start_time: g.start_time, end_time: g.end_time,
    part_item_infos: live(g).slice(0, 3).map((p) => ({ item_id: p.item_id, name: `商品-${p.item_id.slice(-3)}` })), invite_code: 'INVITE000001', create_user_id: '',
    distrbutor_infos: g.buyer_ids.map(buyerObj), status: g.status, ...(g.lock_status ? { lock_status: g.lock_status } : {}),
});
const headerRow = (g) => ({
    status: g.status, plan_type: 3, group_id: g.group_id, name: g.name, distrbutor_infos: g.buyer_ids.map(buyerObj), start_time: g.start_time, end_time: g.end_time, invite_code: 'INVITE000001',
    ...(g.lock_status ? { lock_status: g.lock_status } : {}),
});
const planRow = (g, p) => ({
    history_online: false, coupons: [], seller_point: '', target_id: p.item_id, target_type: 1, end_time: g.end_time, business_code: 5, group_id: g.group_id, status: p.status, seller_id: SELLER,
    item_info: { buyable: true, stock: 9, buyer_hot_sale: false, trending_product: false, name: `商品-${p.item_id.slice(-3)}`, image: 'https://img.invalid/a.png', category_ids: [id24('c', 1)], carriage_insurance: false, price_min: '19.90', price_max: '19.90', channel_item: false, potential_item: false, item_id: p.item_id },
    plan_id: p.plan_id, plan_type: 3, rate: String(p.rate_bp), start_time: g.start_time, percent_rate: (p.rate_bp / 100).toFixed(1), ...(p.lock_status ? { lock_status: p.lock_status } : {}),
});

/**
 * cfg: groups, buyers, catalogue {itemId: {buyable, validate_info}}, commissionRule ('true' | 'false' | undefined: the switch's text), taskPolls (reads before a task is done, default 2),
 * taskStatus (the status a task ends with, default 2), taskResult (its result_content), partial (a create / add applies only its first item), ignoreWrite (the platform answers ok and does
 * nothing), keepOldRate (a rate edit is accepted and the old rate stays), lagReads (the first n reads of the item rows after a write show the state before it), answers {create: …} (an
 * answer to send instead), removedRowsStay (a removed row is still listed with status 4), deletedReadable (a deleted group's header still answers, with status 4), duplicateOnCreate
 * (a create makes two groups of the name), throwOnWrite (the connection dies after the request left), ignoreFilters (the list ignores its filters), applyOnFailure (a task that ends FAIL or TIME_OUT
 * has applied the write all the same), stopStatus (the status a stopped group is read with, when it is not 3), buyerListTotal (the group's own count of its buyers, when it is not the header's).
 */
export function platform(cfg = {}) {
    const st = {
        buyers: new Set(cfg.buyers ?? [B1, B2]),
        catalogue: new Map(Object.entries(cfg.catalogue ?? { [I1]: {}, [I2]: {}, [I3]: {} })),
        groups: (cfg.groups ?? []).map(clone), tasks: new Map(), writes: [], n: 100, wrote: false, lag: 0,
    };
    const next = (prefix) => { st.n += 1; return id24(prefix, st.n); };
    const found = (id) => st.groups.find((g) => g.group_id === id);
    const task = (apply) => {
        const id = `TASK${next('t')}`;
        st.tasks.set(id, { polls: 0, applied: false, apply });
        return ok({ task_id: id });
    };
    const rateBp = (text) => Math.round(Number(text) * 100);
    const apply = {
        create: (b) => () => {
            if (cfg.ignoreWrite) return;
            const make = (name) => ({
                group_id: next('g'), name, status: b.group_info.start_time > SIM_NOW + 1000 ? 1 : 2, start_time: b.group_info.start_time, end_time: b.group_info.end_time,
                buyer_ids: [...b.group_info.distributor_ids], plans: b.plan_infos.slice(0, cfg.partial ? 1 : undefined).map((p) => ({ plan_id: next('p'), item_id: p.item_id, rate_bp: rateBp(p.distributor_rate), status: 2 })),
            });
            st.groups.push(make(b.group_info.name));
            if (cfg.duplicateOnCreate) st.groups.push(make(b.group_info.name));
        },
        add: (b) => () => {
            const g = found(b.group_id);
            if (cfg.ignoreWrite || !g) return;
            for (const p of b.plan_infos.slice(0, cfg.partial ? 1 : undefined)) g.plans.push({ plan_id: next('p'), item_id: p.item_id, rate_bp: rateBp(p.distributor_rate), status: 2 });
        },
        update: (b) => () => {
            const g = found(b.group_id);
            if (cfg.ignoreWrite || !g) return;
            for (const r of b.plan_infos.slice(0, cfg.partial ? 1 : undefined)) {
                const p = g.plans.find((x) => x.plan_id === r.plan_id);
                if (!p) continue;
                if (r.plan_status === 4) p.status = 4;
                else if (r.distributor_rate !== undefined && !cfg.keepOldRate) p.rate_bp = rateBp(r.distributor_rate);
            }
        },
    };
    const handler = (r) => {
        const p = r.pathname;
        const afterWrite = st.wrote;
        if (p.endsWith('/query_group_list')) {
            const q = cfg.ignoreFilters ? {} : r.query;
            let rows = st.groups.filter((g) => g.status !== 4);
            if (q.name_key_word) rows = rows.filter((g) => g.name.includes(q.name_key_word));
            if (q.plan_status) rows = rows.filter((g) => String(g.status) === q.plan_status);
            if (q.target_id) rows = rows.filter((g) => live(g).some((x) => x.item_id === q.target_id));
            if (q.nick_key_word) rows = rows.filter((g) => g.buyer_ids.some((b) => `${NICK}-${b.slice(-3)}`.includes(q.nick_key_word)));
            const size = Number(r.query.limit);
            const page = Number(r.query.page);
            return ok({ total: rows.length, plan_group_infos: rows.slice((page - 1) * size, page * size).map(listRow) });
        }
        if (p.endsWith('/query_group')) {
            const g = found(r.query.group_id);
            if (!g || (g.status === 4 && !cfg.deletedReadable)) return ok(null);
            return ok({ plan_group_info: headerRow(g) });
        }
        if (p.endsWith('/query_plan_group_distributor_list')) {
            // the group's own paged list of its buyers (the 买手信息 drawer): its total is a second opinion on the header's list
            const g = found(r.query.group_id);
            if (!g) return ok({ total: 0 });
            const limit = Number(r.query.limit);
            const page = Number(r.query.page);
            return ok({ total: cfg.buyerListTotal ?? g.buyer_ids.length, distributor_infos: g.buyer_ids.slice((page - 1) * limit, page * limit).map((id) => ({ avatar: AVATAR, user_id: id, nick_name: `${NICK}-${id.slice(-3)}`, fans_count: 99 })) });
        }
        if (p.endsWith('/query_plan_list')) {
            const g = found(r.body.group_id);
            if (!g) return ok({ plan_infos: [], result: { success: true }, total: 0 });
            let rows = cfg.removedRowsStay ? g.plans : live(g);
            if (afterWrite && st.lag > 0) { st.lag -= 1; rows = st.before?.get(g.group_id) ?? []; }      // a read that lags: the state before the write (nothing, for a group the write made)
            return ok({ result: { success: true }, total: rows.length, plan_infos: rows.map((x) => planRow(g, x)) });
        }
        if (p.endsWith('/get_task')) {
            const t = st.tasks.get(r.query.task_id);
            if (!t) return ok(null);
            t.polls += 1;
            if (t.polls < (cfg.taskPolls ?? 2)) return ok({ result: { status: 1, doing_content: { alter_msg: '计划编辑中' } } });
            if (!t.applied) { t.applied = true; if (((cfg.taskStatus ?? 2) !== 4 && (cfg.taskStatus ?? 2) !== 5) || cfg.applyOnFailure) t.apply(); }
            return ok({ result: { status: cfg.taskStatus ?? 2, result_content: cfg.taskResult ?? {} } });
        }
        if (p.endsWith('/distributors/list')) return ok(r.body.user_ids.filter((id) => st.buyers.has(id)).map(buyerObj));
        if (p.endsWith('/distributor/search')) {
            const hit = [...st.buyers].filter((id) => r.body.query.split('\n').some((q) => `${NICK}-${id.slice(-3)}` === q.trim()));
            if (!hit.length) return { code: 50070001, success: false, msg: '未找到该主播，请检查姓名是否正确' };
            return ok(hit.map((id) => ({ note_cnt: 3, user_id: id, nick_name: `${NICK}-${id.slice(-3)}`, avatar: AVATAR, fan_cnt: 99 })));
        }
        if (p.endsWith('/query_seller_item_list')) {
            const key = r.body.key_word;
            const rows = [...st.catalogue.entries()].filter(([id]) => !key || id === key).map(([id, c]) => ({
                name: `商品-${id.slice(-3)}`, potential_item: false, buyer_hot_sale: false, price_min: '19.90', item_id: id, image: 'x', buyable: c.buyable ?? true, price_max: '19.90', channel_item: false,
                trending_product: false, target_type: 1, category_ids: [], carriage_insurance: false, stock: 3, buyer_match_info: { main_purchasing_crows: [], match_buyer: false }, ...(c.validate_info ? { validate_info: c.validate_info } : {}),
            }));
            return ok({ result: { success: true }, total: rows.length, item_infos: rows });
        }
        if (p.endsWith('/commoncheck/byuser')) {
            const data = { default_not_need_return: 'false', guide_sample_switch: 'false', open_sample_switch: 'true', similar_buyer: 'true', k_recruitment: 'false', find_buyer_agent_gray: 'true', t_brand_activity_spec: 'true' };
            if (cfg.commissionRule !== undefined) data.commission_rate = cfg.commissionRule === null ? null : cfg.commissionRule;
            else data.commission_rate = 'true';
            return ok({ result: { success: true }, data });
        }
        if (WRITE_PATHS.includes(p)) {
            st.writes.push({ pathname: p, body: r.body, rawBody: r.rawBody });
            if (!st.before) st.before = new Map();
            for (const g of st.groups) st.before.set(g.group_id, g.plans.map(clone));
            st.wrote = true;
            st.lag = cfg.lagReads ?? 0;
            if (cfg.throwOnWrite) throw new Error('socket hang up');
            if (cfg.answers?.[p]) return cfg.answers[p];
            if (p.endsWith('/create_group_with_plan')) return task(apply.create(r.body));
            if (p.endsWith('/batch_create_plan')) return task(apply.add(r.body));
            if (p.endsWith('/batch_update_plan')) return task(apply.update(r.body));
            // update_group: a save, a stop (3) or a delete (4); synchronous
            const g = found(r.body.group_info.group_id);
            if (g && !cfg.ignoreWrite) {
                const gi = r.body.group_info;
                if (gi.plan_status !== undefined) g.status = gi.plan_status === 3 && cfg.stopStatus ? cfg.stopStatus : gi.plan_status;
                else Object.assign(g, { name: gi.name, buyer_ids: [...gi.distributor_ids], start_time: gi.start_time, end_time: gi.end_time });
            }
            return ok({});
        }
        throw new Error(`unexpected request ${r.method} ${p}`);
    };
    return { st, handler };
}
