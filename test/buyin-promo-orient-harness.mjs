// Harness for the tests of the two LAYERED creates (test/buyin-promo-designated.test.mjs, test/buyin-promo-layered.test.mjs). Not a test file.
//
// It sits on test/buyin-write-harness.mjs (the real PageTransport over a stand-in connection, the fake platform with the 已推广商品 table, the strategy drawer and the shop's switches) and
// adds the answers of the requests the layered creates make and the base harness does not know: getPromotionData, allKolCosLimit, check/user, getStrategyKolList, the strategy circle's
// filter and the new shapes of StrategyCreate. The platform behind it answers ONLY the shapes the page's code shows (no answer of any of these has ever been captured): every id, uid and
// number is made up, every field of a made-up row has its own value. `now` is the clock the command reads through ctx.now (a test fixes it).

import { main } from '../src/cli.mjs';
import {
    OPS, dstrat, makePlatform, navigationData, opsOf, pid, rawAnswer, rawEnvelope, row, strategyRow, transportHook, SITE,
} from './buyin-write-harness.mjs';

export { OPS, SITE, dstrat, navigationData, opsOf, pid, rawAnswer, rawEnvelope, row, strategyRow };

/** 2026-10-20 10:00:00 Beijing time (02:00 UTC): the fixed clock of the tests. */
export const NOW = Date.UTC(2026, 9, 20, 2, 0, 0);

/** The clock of the creators the fake platform lists (kol_info.now_time) and the next midnight a scheduled add or removal takes effect at. */
export const NOW_TEXT = '2026-10-20 10:00:00';
export const TOMORROW_TEXT = '2026-10-21 00:00:00';

/** One kol_info of getStrategyKolList as the first real answer (2026-10-21) shows it, with made-up values: a plain uid, an app_id, kol_source 1, add_time, del_time "3000-01-01 00:00:00" while listed, now_time. */
export const kolInfo = (uid, over = {}) => ({
    uid, u_name: '测试达人', img_url: 'https://example.invalid/a.png', level: 3, add_time: '2026-10-19 09:29:25', source: 1, app_id: 1128, del_time: '3000-01-01 00:00:00', now_time: NOW_TEXT,
    encrypt_uid: `enc-${uid}`, kol_source: 1, operations: [], ...over,
});

/** The navigation of a shop on the layered create page: is_multi_level true, the double commission offered unless a test says no, a creators limit of 150. */
export const layeredNavigation = (over = {}) => navigationData({ is_multi_level: true, is_ad_double_cos: true, strategy_single_edit_limit: 150, ...over });

/** A getPromotionData row of the product `n` of the table row `r` (the keys the page's code reads, every one with its own value). */
export const dataRow = (r, over = {}) => ({
    product_id: r.product_id, title: r.title, cos_ratio: r.cos_ratio, cos_ratio_ad: -1, bool_has_circle_strategy: false, need_show_subsidy_agreement: false,
    low_cos_info: { low_cos_limit: 2 }, cover_kol_level: 1, ...over,
});

/**
 * A filter answer of the strategy scene in the shape the page's code reads (no real answer has ever been seen): the level group (a checkbox group whose header fields are the options), the
 * category group (main_cate_new: options as header fields), a sales group (the two band fields as ratio fields with children, which the page merges into one range), a single-choice
 * field (fans gender), a multiple choice with a disabled option (fans age) and a cascade field (city) that the page's models keep but this tool does not take.
 */
export const filterAnswer = (over = {}) => ({
    headers: [
        { name: '达人等级', type: 'checkbox', header: [{ name: '不限', field_name: 'author_level_new', value: '-1' }, ...[1, 2, 3].map((n) => ({ name: `LV${n}`, field_name: 'author_level_new', value: String(n) }))] },
        { name: '主推类目', header: [{ name: '服饰', field_name: 'main_cate_new', value: '10' }, { name: '食品', field_name: 'main_cate_new', value: '20' }, { name: '家居', field_name: 'main_cate_new', value: '30' }] },
        {
            name: '销售额', header: [
                { name: '近30天结算总额下限', type: 'ratio', field_name: 'sales_30d_bottom', children: [{ name: '0', value: '0' }, { name: '5000', value: '5000' }, { name: '10000', value: '10000' }] },
                { name: '近30天结算总额上限', type: 'ratio', field_name: 'sales_30d_top', children: [{ name: '5000', value: '5000' }, { name: '10000', value: '10000' }, { name: '50000', value: '50000' }] },
            ],
        },
        {
            name: '粉丝', header: [
                { name: '粉丝性别', type: 'ratio', field_name: 'fans_gender', children: [{ name: '不限', value: '-1' }, { name: '男', value: '1' }, { name: '女', value: '2' }] },
                { name: '粉丝年龄', type: 'checkbox', field_name: 'fans_age', children: [{ name: '18-23', value: '1' }, { name: '24-30', value: '2' }, { name: '31-40', value: '3', invalid: true }] },
            ],
        },
        { name: '粉丝城市', header: [{ name: '北京', type: 'cascade', field_name: 'fans_city_code', value: '110000' }] },
    ],
    ...over,
});

/**
 * The fake platform of the layered creates. Options (all optional):
 *   rows, strategies, navigation        as makePlatform (navigation defaults to layeredNavigation())
 *   data(rows) → the answer's data      getPromotionData (default: a map by product id of dataRow(…) of the table's rows)
 *   limits                              { cos_ratio_limit, orien_kol_cos_ratio_limit } of allKolCosLimit (default: both empty)
 *   check(body) → data                  check/user (default: every creator addable, with the reminder `reminders[uid]` when a test gives one)
 *   filter                              the filter answer's data (default filterAnswer())
 *   write                               'ok' | 'ignored' (acknowledged, nothing made) | 'refuse' (a business refusal) | 'errors' (error_strategy entries with an HTML pro_error_reason for the first product)
 *                                       | 'lost' (made, then the connection fails) | 'wall' (HTTP 429) | 'two' (two strategies per product) | 'count1' (succ_strategy_count 1)
 *   mutate({ kind, productId, strategy, kols, body, index })   a test may alter what was made (a masked uid, another end time …) before it is stored; returning false drops it
 *   override(payload, state)            answers any request itself first (a wall, a list of another shape …); drift(state) runs on every read of the 已推广商品 table (a product that moves)
 *   afterCreate(state, body)            runs after a StrategyCreate was applied; reminders { uid: text } the 策略变更提醒 of the default check
 *   kolsAnswer(strategyId, kols) → data of getStrategyKolList (default: a list of { kol_info })
 *   kolsTotal                           the `total` getStrategyKolList answers: a number, or (strategyId, kols, data) → number (default: the number of rows given)
 *   defaultInDrawer                     false (the default: a created default strategy shows in the 已推广商品 row only) | true (it also shows in the drawer as a kind-1 strategy with
 *                                       the ad_requirement it was sent) | 'two' (two kind-1 strategies per product)
 *   answerData(ok, ids, body) → the data StrategyCreate answers (default { succ_product_count, succ_strategy_count, error_strategy: [] })
 *   kols                                { strategy id: [kol_info …] } the creators getStrategyKolList answers for a strategy (also settable later in platform.orient.kols)
 *   edit                                the StrategyEdit of a designated strategy (a body with add_users / del_users; the commission-only edit of the drawer stays the base's):
 *                                       'ok' | 'ignored' (acknowledged, nothing changed) | 'refuse' (a business refusal) | 'wall' (HTTP 429) | 'lost' (changed, then the connection fails)
 *   editAdd                             'listed' (the default: an added creator is listed with add_time now) | 'scheduled' (add_time is the next midnight: a creator moved in from another strategy)
 *                                       | 'untimed' (listed without an add_time) | 'nonow' (listed without a now_time)
 *   editRemoval                         'gone' (the default: a removed creator leaves the list at once) | 'scheduled' (it stays listed with del_time the next midnight)
 *   editDecrease                        'applied' (the default) | 'pending' (a lower commission is not applied: the row keeps its value and shows edit_cos_text)
 *   editLag                             a number of reads of the product's drawer list after the edit that still show the OLD state (0: none); the creators follow the drawer
 *   editRowLag / editKolLag             the same for the drawer row alone (the creators show at once) / the creator list alone (the row shows at once): drawer reads / creator-list reads
 *   editPending                         'kept' (the default: a pending commission adjustment of the row stays unless the commission value changes) | 'cleared' (an edit clears it)
 *   afterEdit(state, body)              runs after the edit was applied (or queued); the test may alter the platform again
 * The state has: orient { checks (the bodies), checkHeaders (the headers of each check, [name, value] pairs), creates, edits (the bodies of the designated edits), kolReads, filterReads, dataReads, limitReads }, strategies (the drawer),
 * writes (every StrategyCreate body and its headers), plus makePlatform's.
 */
export function makeOrientPlatform({
    rows = [row(1), row(2)], strategies = [], navigation = layeredNavigation(), data = null, limits = {}, check = null, filter = filterAnswer(), write = 'ok', mutate = null, kolsAnswer = null,
    kolsTotal = null, defaultInDrawer = false, answerData = null, reminders = {}, afterCreate = null, override: first = null, drift = null,
    kols: seeded = {}, edit = 'ok', editAdd = 'listed', editRemoval = 'gone', editDecrease = 'applied', editLag = 0, editRowLag = 0, editKolLag = 0, editPending = 'kept', afterEdit = null,
} = {}) {
    const orient = {
        checks: [], checkHeaders: [], creates: [], edits: [], kolReads: [], filterReads: [], dataReads: [], limitReads: [], kols: new Map(Object.entries(seeded).map(([k, v]) => [k, structuredClone(v)])), next: 100, write,
        reminders: { ...reminders }, edit, editAdd, editRemoval, editDecrease, editLag, editPending, pendingEdit: null, pendingKols: null,
    };
    // what a StrategyEdit of a designated strategy does to the platform: the creators, and the terms of the row
    const applyCreators = (st, body) => {
        const list = orient.kols.get(body.strategy_id) ?? [];
        for (const u of body.add_users ?? []) {
            const k = kolInfo(u.user_id, { app_id: u.app_id, kol_source: u.kol_source, add_time: orient.editAdd === 'scheduled' ? TOMORROW_TEXT : NOW_TEXT });
            if (orient.editAdd === 'untimed') delete k.add_time;
            if (orient.editAdd === 'nonow') delete k.now_time;
            list.push(k);
        }
        for (const d of body.del_users ?? []) {
            const at = list.findIndex((k) => k.uid === d.user_id && k.app_id === d.app_id);
            if (at < 0) continue;
            if (orient.editRemoval === 'scheduled') list[at].del_time = TOMORROW_TEXT; else list.splice(at, 1);
        }
        orient.kols.set(body.strategy_id, list);
    };
    const applyRow = (st, body) => {
        const entry = st.strategies.find((e) => e.row.strategy_id === body.strategy_id);
        if (entry === undefined) return;
        const info = body.cos_ratio_info;
        const row = entry.row;
        if (info !== undefined) {
            const was = row.cos_ratio?.cos_ratio;
            if (orient.editDecrease === 'pending' && was !== undefined && info.cos_ratio < was) {
                row.edit_cos_text = `${info.cos_ratio}%`;
                if (info.cos_ratio_type === 3) row.edit_cos_text_ad = `${info.ladder_cos_ratio}%`;
            } else {
                row.cos_ratio = { ...row.cos_ratio, cos_ratio_type: info.cos_ratio_type, cos_ratio: info.cos_ratio, ladder_cos_ratio: info.ladder_cos_ratio ?? 0, ladder_bar: info.ladder_bar };
                if (orient.editPending === 'cleared' || info.cos_ratio !== was) {
                    delete row.edit_cos_text;
                    delete row.edit_cos_text_ad;
                }
            }
            row.strategy_info = { ...(row.strategy_info ?? {}), ad_requirement: info.ad_requirement ?? row.strategy_info?.ad_requirement ?? [] };
        }
        if (body.end_time !== undefined) row.end_time = body.end_time;
    };
    const platform = makePlatform({
        rows, strategies, navigation, drift,
        override(payload, st) {
            const url = new URL(payload.url);
            const path = url.pathname;
            const replaced = first?.(payload, st);
            if (replaced !== undefined) return replaced;
            // a drawer read of a product while an edit is still "in flight": the first `editLag` of them show the old state, the next applies the edit
            if (path === '/pc/api/strategy/getStrategyList' && orient.pendingEdit !== null) {
                orient.pendingEdit.seen += 1;
                if (orient.pendingEdit.seen > orient.pendingEdit.reads) { orient.pendingEdit.apply(); orient.pendingEdit = null; }
                return undefined;
            }
            if (path === '/pc/api/strategy/getStrategyKolList' && orient.pendingKols !== null) {
                orient.pendingKols.seen += 1;
                if (orient.pendingKols.seen > orient.pendingKols.reads) { orient.pendingKols.apply(); orient.pendingKols = null; }
            }
            if (path === '/pc/api/strategy/getPromotionData') {
                orient.dataReads.push(Object.fromEntries(url.searchParams));
                const asked = url.searchParams.get('product_id').split(',');
                const mine = st.rows.filter((r) => asked.includes(r.product_id));
                return rawAnswer(payload, rawEnvelope(data ? data(mine) : Object.fromEntries(mine.map((r) => [r.product_id, dataRow(r)]))));
            }
            if (path === '/pc/api/strategy/allKolCosLimit') {
                orient.limitReads.push(Object.fromEntries(url.searchParams));
                return rawAnswer(payload, rawEnvelope(structuredClone(limits)));
            }
            if (path === '/pc/api/strategy/check/user') {
                const body = JSON.parse(payload.body);
                orient.checks.push(body);
                orient.checkHeaders.push(payload.headers);
                const answer = check ? check(body) : {
                    user_success_result: Object.fromEntries(body.add_users.map((u) => [u.user_id, orient.reminders[u.user_id] ?? ''])),
                    user_info: Object.fromEntries(body.add_users.map((u) => [u.user_id, { u_name: '测试达人', img_url: 'https://example.invalid/a.png' }])),
                };
                return rawAnswer(payload, rawEnvelope(answer));
            }
            if (path === '/pc/api/strategy/getStrategyKolList') {
                const q = Object.fromEntries(url.searchParams);
                orient.kolReads.push(q);
                const kols = orient.kols.get(q.strategy_id) ?? [];
                const answer = kolsAnswer ? kolsAnswer(q.strategy_id, kols) : kols.map((k) => ({ kol_info: k }));
                const total = kolsTotal === null ? (Array.isArray(answer) ? answer.length : 0) : typeof kolsTotal === 'function' ? kolsTotal(q.strategy_id, kols, answer) : kolsTotal;
                return rawAnswer(payload, { st: 0, code: 0, msg: '', data: answer, total, extra: { log_id: 'log-made-up', now: 1790000000 } });
            }
            if (path === '/square_pc_api/square/filter') {
                orient.filterReads.push(Object.fromEntries(url.searchParams));
                return rawAnswer(payload, rawEnvelope(structuredClone(filter)));
            }
            if (path === '/pc/api/strategy/edit' && payload.method === 'POST') {
                const body = JSON.parse(payload.body);
                // the designated edit page's body carries both lists; the drawer's commission-only edit is the base harness's
                if (!Array.isArray(body.add_users) || !Array.isArray(body.del_users)) return undefined;
                st.writes.push({ method: 'POST', path, body, headers: payload.headers });
                orient.edits.push(body);
                if (orient.edit === 'wall') return rawAnswer(payload, {}, { status: 429 });
                if (orient.edit === 'refuse') return rawAnswer(payload, { st: 2001, code: 2001, msg: '修改失败', data: {} });
                if (orient.edit !== 'ignored') {
                    if (orient.editLag > 0) {
                        orient.pendingEdit = { apply: () => { applyCreators(st, body); applyRow(st, body); }, reads: orient.editLag, seen: 0 };
                    } else {
                        if (editRowLag > 0) orient.pendingEdit = { apply: () => applyRow(st, body), reads: editRowLag, seen: 0 }; else applyRow(st, body);
                        if (editKolLag > 0) orient.pendingKols = { apply: () => applyCreators(st, body), reads: editKolLag, seen: 0 }; else applyCreators(st, body);
                    }
                }
                afterEdit?.(st, body);
                if (orient.edit === 'lost') throw Object.assign(new Error('the DevTools connection closed before Runtime.evaluate answered'), { code: 'CDP_CLOSED' });
                return rawAnswer(payload, rawEnvelope({}));
            }
            if (path === '/pc/api/strategy/create' && payload.method === 'POST') {
                const body = JSON.parse(payload.body);
                st.writes.push({ method: 'POST', path, body, headers: payload.headers });
                orient.creates.push(body);
                if (orient.write === 'wall') return rawAnswer(payload, {}, { status: 429 });
                if (orient.write === 'refuse') return rawAnswer(payload, { st: 2001, code: 2001, msg: '创建策略失败', data: {} });
                const ids = body.product_ids.split(',');
                let ok = 0;
                const errors = [];
                ids.forEach((id, i) => {
                    if (orient.write === 'errors' && i === 0) {
                        errors.push({ product_id: id, product_name: '测试商品', strategy_type: body.orient_kol_strategy.length > 0 ? 2 : 3, cos_ratio: { cos_ratio: 25, cos_ratio_type: 1, ladder_cos_ratio: 0 }, pro_error_reason: '<span class="e">达人&nbsp;已在其他策略中</span><br/>请&lt;调整&gt;后再提交 &amp; 重试' });
                        return;
                    }
                    ok += 1;
                    if (orient.write === 'ignored') return;
                    const r = st.rows.find((x) => x.product_id === id);
                    const make = (kind, extra) => {
                        const entry = { productId: id, strategy: strategyRow(orient.next, { valid_kol_range: kind, status: 1, source: 1, operations: opsOf(OPS.effective), ...extra.strategy }), kols: extra.kols ?? [] };
                        orient.next += 1;
                        if (mutate && mutate({ kind, productId: id, strategy: entry.strategy, kols: entry.kols, body, index: i }) === false) return; // a test may drop a strategy the platform "forgot"
                        st.strategies.push({ productId: id, row: entry.strategy });
                        orient.kols.set(entry.strategy.strategy_id, entry.kols);
                    };
                    if (body.orient_kol_strategy.length > 0) {
                        const o = body.orient_kol_strategy[0];
                        const info = o.cos_ratio[i];
                        for (let k = 0; k < (orient.write === 'two' ? 2 : 1); k += 1) {
                            make(2, {
                                strategy: { cos_ratio: { cos_ratio_type: info.cos_ratio_type, cos_ratio: info.cos_ratio, ladder_cos_ratio: info.ladder_cos_ratio, ladder_bar: info.ladder_bar }, end_time: o.end_time, start_time: '2026-10-20 10:00:00', strategy_info: { ad_requirement: info.ad_requirement } },
                                kols: o.user_info.map((u) => ({ uid: u.user_id, u_name: '测试达人', img_url: 'https://example.invalid/a.png', app_id: u.app_id, level: 3, kol_source: u.kol_source, add_time: '2026-10-20 10:00:00' })),
                            });
                        }
                    } else {
                        const all = body.all_kol_strategy;
                        if (all && Array.isArray(all.cos_ratio) && r) {
                            const info = all.cos_ratio_info[i];
                            r.strategy_id = `3000000000000009${String(id).slice(-3)}`;
                            r.strategy_info = { ...r.strategy_info, kol_type: [1], all_strategy_id: r.strategy_id };
                            r.cos_ratio = all.cos_ratio[i];
                            r.cos_info = { ...r.cos_info, cos_ratio: all.cos_ratio[i], all_cos_ratio_type: info.cos_ratio_type, ...(info.cos_ratio_type === 3 ? { cos_ratio_ad: info.ladder_cos_ratio } : {}) };
                            r.status = 2;
                            // the platform lists a created default in the drawer as a kind-1 strategy (the page's own `is_default: 1 === valid_kol_range`)
                            if (defaultInDrawer) {
                                for (let k = 0; k < (defaultInDrawer === 'two' ? 2 : 1); k += 1) {
                                    make(1, { strategy: { cos_ratio: { cos_ratio_type: info.cos_ratio_type, cos_ratio: info.cos_ratio, ladder_cos_ratio: info.ladder_cos_ratio }, start_time: '2026-10-20 10:00:00', strategy_info: { ad_requirement: info.ad_requirement } } });
                                }
                            }
                        }
                        for (const circle of body.condition_circle_strategy) {
                            const info = circle.cos_ratio_info[i];
                            make(3, {
                                strategy: {
                                    cos_ratio: { cos_ratio_type: info.cos_ratio_type, cos_ratio: info.cos_ratio, ladder_cos_ratio: info.ladder_cos_ratio }, end_time: circle.end_time, start_time: '2026-10-20 10:00:00',
                                    circle_condition: { condition_circle_info: circle.condition_circle_info }, strategy_info: { ad_requirement: info.ad_requirement },
                                },
                            });
                        }
                    }
                });
                afterCreate?.(st, body);
                if (orient.write === 'lost') throw Object.assign(new Error('the DevTools connection closed before Runtime.evaluate answered'), { code: 'CDP_CLOSED' });
                const d = answerData ? answerData(ok, ids, body, errors) : { succ_product_count: orient.write === 'count1' ? 1 : ok, succ_strategy_count: orient.write === 'count1' ? 1 : ok, error_strategy: errors };
                return rawAnswer(payload, rawEnvelope(d));
            }
            return undefined;
        },
    });
    platform.orient = orient;
    return platform;
}

/** `dy buyin <name> …argv` through main() with the module under test, the clock fixed at `now` (ctx.now); what the terminal saw and how many transports were made and closed. */
export async function runAt(name, module, argv, platform, { now = () => NOW, env = {} } = {}) {
    platform.sleeps = platform.sleeps ?? [];
    const out = [];
    const err = [];
    const hook = transportHook(platform);
    const code = await main(['buyin', name, ...argv], {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: { DY_CDP_ENDPOINT: 'http://127.0.0.1:9', ...env },
        commands: { buyin: { [name]: module } }, makeTransport: hook.make, now, sleep: async (ms) => { platform.sleeps.push(ms); },
    });
    const text = out.join('');
    return { code, out: text, err: err.join(''), made: hook.count.made, closed: hook.count.closed, ledger: hook.count.ledger, json: () => JSON.parse(text), platform };
}
