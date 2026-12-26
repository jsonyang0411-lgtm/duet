// 用户 (`user-assets`, `fan-group`, `crowds`, `operation-plans`, `sms-templates`), against a simulated platform shaped like the real answers of 2026-10-08 (docs/VALIDATION.md §三十一):
// numbers as numbers or numeric text, changes as "+n" / "+n%" / "-" / the literal "undefined", the types the overview leaves out, the stray seller id in every answer, the content
// authors, the recommended crowds whose ids are the config's. Asserted: what is sent (the page's forms, the signing of three frontends), the checks, what is withheld without
// --raw, the refusals before anything is sent, and that nothing but reads goes out (no crowd, plan or template is created, nothing is switched).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HttpTransport } from '../src/http.mjs';
import { normalizeSession } from '../src/session.mjs';
import { SIGN_PROFILES, decodeXsCommon, profileForPath } from '../src/sign.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import {
    CROWD_TABS, PATHS, PAY_SEMANTICS, SWITCH_QUERY, USER_TYPES, cardDiff, cardValue, contentBody, crowdsQuery, readAssetConfig, readAssetOverview, readBenefitDisplay, readContentDetail, readCrowds,
    readDisplay, readSceneDetail, readSwitchType, readUnseen, sceneBody,
} from '../src/ark/users.mjs';
import { derive } from '../src/ark/user-assets-reconcile.mjs';
import * as userAssetsCmd from '../src/commands/user-assets.mjs';
import * as crowdsCmd from '../src/commands/crowds.mjs';
import * as plansCmd from '../src/commands/operation-plans.mjs';
import * as smsCmd from '../src/commands/sms-templates.mjs';
import * as fanGroupCmd from '../src/commands/fan-group.mjs';
import { cli, fakeChrome } from './support/cli.mjs';

const session = normalizeSession({ cookie: 'a1=A1VALUE0123456789abc', a1: 'A1VALUE0123456789abc', b1: 'B1FINGERPRINT0123456', accessToken: 'AT-TOKEN0123456789' });
const NOW = new Date('2026-10-08T06:35:50Z');          // Beijing 2026-10-08: the page asks for 20261007
const ok = (data) => ({ code: 0, success: true, msg: '成功', data });
const mismatch = (e) => e.code === 'SCHEMA_MISMATCH';
const usage = (e) => e.code === 'USAGE' && e.exitCode === 2;
const DTM = '20261007';

// ── the simulated answers (synthetic; identity fields carry ZZZ markers) ──

const CONFIG = (dtm) => ({
    configs: Object.values(USER_TYPES).map((t, i) => ({ name: t.name, sellerUserType: t.code, dataKey: String(t.code), parentKey: 'buy', newParentKey: 'devision', recommendCrowdId: 50001 + i, opSuggestions: [{}, {}] })),
    crowdParents: [{ key: 'acknowledge', name: 'A - 了解' }], newCrowdParents: [{ key: 'devision', name: '用户分层' }, { key: 'individual', name: '用户身份' }], version: 1, dtm,
});
const SIZES = { 203: 4321, 204: 210, 205: 17 };
const OVERVIEW = (dtm) => ({ seller_id: 'SELLER-ID-ZZZ', dtm, diff_length: 30, response: { success: true },
    user_type_card_info_map: { 203: { value: SIZES[203], diff: '+321', title: '了解' }, 204: { value: SIZES[204], diff: '+12', title: '兴趣' }, 205: { value: SIZES[205], diff: '+3', title: '新客' } } });
const day = (dtm, back) => { const d = new Date(`${dtm.slice(0, 4)}-${dtm.slice(4, 6)}-${dtm.slice(6, 8)}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - back); return d.toISOString().slice(0, 10); };
const card = (title, value, diff, cardNo) => ({ title, value, diff, ...(cardNo ? { card_no: cardNo } : {}) });
function scene(body, cfg = {}) {
    const type = body.seller_user_type;
    const size = SIZES[type];
    const days = size === undefined ? 0 : Math.min(Math.max(body.date_period, 30) + 1, cfg.historyDays ?? 33);
    const trend = Array.from({ length: days }, (_, i) => ({ x_value: day(body.dtm, days - 1 - i), y_value: i === days - 1 ? size : Math.max(0, size - (days - 1 - i)) }));
    const buyer = type >= 205;
    const people = type === 205 ? SIZES[205] : 0;
    return {
        seller_id: 'SELLER-ID-ZZZ', dtm: body.dtm, seller_user_type: type, date_period: body.date_period, diff_length: 30, response: { success: true }, ...(type === 205 ? { rebuy_period: body.rebuy_period ?? 180 } : {}),
        total_crowd_trend_list: trend, user_type_list: [],
        scene_type_list: buyer ? [] : [card('阅读笔记人数', 1200, '+100'), card('观看直播人数', 0, '-'), card('浏览商品人数', 300, '+30')],
        trade_scene_list: buyer ? [card('笔记成交人数', 0, '-'), card('直播成交人数', 5, '-2'), card('商品卡成交人数', 0, '-')] : [],
        pay_info_list: buyer ? [card('平均复购频次', '1.0', people ? '+0.00%' : '-', 4), card('同行平均复购频次', '1.3', people ? '+1.20%' : '-', 5), card('年支付金额', people ? '2611' : '0', people ? '+430' : '0', 3),
            card('年支付人数', String(people), people ? '+3' : '0', 1), card(type === 205 ? '新客客单' : '年客单', people ? '153' : '0', people ? '+12' : 'undefined', 2)] : [],
        ...(type === 205 ? { new_user_long_term_value: [{ x_value: '2026-10', y_num_graph: { graph_name: '人数（人）', graph_type: 'line', values: [{ value_name: '当月首购新客数', value: '6' }, { value_name: '新客180天复购数', value: '1' }] },
            y_money_graph: { graph_name: '成交金额（元）', graph_type: 'stackLine', values: [{ value_name: '新客首购金额', value: '812.4' }, { value_name: '新客180天复购金额', value: '23.1' }, { value_name: '新客LTV(首购+复购金额)', value: '835.5' }] } }] } : {}),
    };
}
const AUTHOR = { user_name: 'AUTHOR-NAME-ZZZ', user_id: 'AUTHOR-ID-ZZZ', user_avatar: 'https://avatar.example/ZZZ' };
const note = (n) => ({ content_type: '笔记', title: `note ${n}`, content_id: `65a0000000000000000000${String(n).padStart(2, '0')}`, note_count_info: { share_count: 1, look_count: 20, fav_count: 2, save_count: 0, review_count: 1 },
    trade_note_flag: false, more_info_link: 'https://link.example/x', source_content_cow_infos: { 了解人数: '12' }, cover: 'https://img.example/c', content_user_info: AUTHOR });
const NOTES = [note(1), note(2), note(3)];
function content(body, cfg = {}) {
    const rows = (cfg.notes ?? NOTES).slice((body.page_no - 1) * body.page_size, body.page_no * body.page_size);
    return { seller_id: 'SELLER-ID-ZZZ', dtm: body.dtm, seller_user_type: body.seller_user_type, date_period: body.date_period, diff_length: 30, ads_type: 'all', adv_only: false, response: { success: true },
        source_card_info_map: { [body.selected_key]: [card('了解人数', 12, '+12')] }, source_content_info_map: { [body.selected_key]: rows }, source_content_row_names: ['了解人数'], total_num: (cfg.notes ?? NOTES).length };
}
const crowd = (i, custom) => ({ id: 50001 + i, name: Object.values(USER_TYPES)[i].name, custom, crowdDesc: 'desc', baseCondition: JSON.stringify({ relation: 'and', children: [{ k: '1001', v: '30', o: 'EQUAL' }] }),
    estimateCrowdCounts: 100 + i, crowdInsightStatus: 10, forbidOpReason: '为保证触达效果', forbidInsightReason: '暂时不支持展示用户画像', sellerId: 'SELLER-ID-ZZZ', createUser: { userId: 'STAFF-ZZZ' },
    updateUser: { userId: 'STAFF-ZZZ' }, createTime: 1759800000000, updateTime: 1759900000000 });

function platform(cfg = {}) {
    return (r) => {
        const key = `${r.method} ${r.pathname}`;
        const q = Object.fromEntries(new URLSearchParams(r.search));
        const body = r.rawBody ? JSON.parse(r.rawBody) : null;
        switch (key) {
            case `GET ${PATHS.assetConfig}`: return ok(CONFIG(cfg.dtm ?? q.dtm));
            case `POST ${PATHS.assetOverview}`: return ok(cfg.overview ? cfg.overview(body) : OVERVIEW(body.dtm));
            case `POST ${PATHS.sceneDetail}`: return ok(cfg.scene ? cfg.scene(body) : scene(body, cfg));
            case `POST ${PATHS.contentDetail}`: return ok(content(body, cfg));
            case `GET ${PATHS.crowds}`: {
                const custom = q.custom === 'true';
                const list = cfg.crowds ?? (custom ? [] : [0, 1, 2, 3, 4].map((i) => crowd(i, false)));
                return ok({ recCrowdInfoList: list.slice((Number(q.pageNo) - 1) * Number(q.pageSize), Number(q.pageNo) * Number(q.pageSize)), count: list.length });
            }
            case `GET ${PATHS.plans}`: return ok({ data: cfg.plans ?? [], totalCount: (cfg.plans ?? []).length });
            case 'POST /api/edith/fulfillment/order/page': {
                // the orders of a window (placed between its two ends), paged as asked; `cfg.orderTotal` can claim more rows than exist
                const w = body.time_range_list[0];
                const inWindow = (cfg.orders ?? []).filter((o) => { const ms = Date.parse(`${o.orderedAt.replace(' ', 'T')}+08:00`); return cfg.ordersIgnoreWindow || (ms >= w.start_time && ms <= w.end_time); });
                const rows = inWindow.slice((body.page_no - 1) * body.page_size, body.page_no * body.page_size);
                return ok({ packages: rows, total: cfg.orderTotal ?? inWindow.length });
            }
            case 'GET /api/edith/after-sales/returns/v3': {
                const list = cfg.afterSales ?? [];
                const rows = list.slice((Number(q.page) - 1) * Number(q.number), Number(q.page) * Number(q.number));
                return ok({ after_sales: rows, total_count: cfg.afterSalesTotal ?? list.length, waiting_audit_count: 0 });
            }
            case `GET ${PATHS.smsTemplates}`: return ok({ smsTemplates: cfg.templates ?? [], count: (cfg.templates ?? []).length });
            case `POST ${PATHS.display}`: return ok({ can_display: body.type === 'EARLY_BIRD_ACTIVITY', result: { success: !cfg.displayFails, code: 0 } });
            case `POST ${PATHS.benefitDisplay}`: return ok({ result: { success: true, code: 0, message: 'success' }, can_display: true, can_apply_break_circle_activity: false, can_display_break_circle_activity_info: false, is_activity_signed_up_not_started: false });
            case `POST ${PATHS.switchType}`: return ok({ result: { success: true, code: 0, message: 'success' }, has_switch_new_fans_group: false });
            default: throw new Error(`unexpected request ${key}`);
        }
    };
}
function harness(handler) {
    const seen = [];
    const notes = [];
    const ctx = {
        env: {}, now: () => NOW, note: (m) => notes.push(m),
        transportFactory: () => new HttpTransport({
            session, note: () => {},
            send: async (r) => {
                const u = new URL(r.url);
                const entry = { method: r.method, pathname: u.pathname, search: u.search, rawBody: r.body ?? null, headers: r.headers };
                seen.push(entry);
                return { statusCode: 200, headers: {}, body: JSON.stringify(handler(entry)) };
            },
        }),
    };
    return { ctx, seen, notes };
}
const runWith = async (cmd, opts, cfg) => { const h = harness(platform(cfg)); const out = await cmd.run(opts, h.ctx); return { out, h, r: out.result }; };
const failsWith = async (cmd, opts, cfg, check) => { const h = harness(platform(cfg)); await assert.rejects(() => cmd.run(opts, h.ctx), check); return h; };

// ════════ the pure parts ════════

test('card values and changes: numbers or numeric text; "-" and "" missing; the change is people, a percentage, or nothing — the literal "undefined" included', () => {
    assert.deepEqual(cardValue(12), { value: 12 });
    assert.deepEqual(cardValue('2.5'), { value: 2.5 });
    for (const m of ['-', '', null, undefined]) assert.equal(cardValue(m).missing, true, String(m));
    for (const b of ['abc', '1,000', NaN]) assert.equal(cardValue(b).bad, true, String(b));
    assert.deepEqual(cardDiff('+321'), { raw: '+321', change: 321, kind: 'absolute' });
    assert.deepEqual(cardDiff('-2'), { raw: '-2', change: -2, kind: 'absolute' });
    assert.deepEqual(cardDiff('+1.20%'), { raw: '+1.20%', change: 1.2, kind: 'percent' });
    for (const n of ['-', 'undefined', '', null, undefined]) assert.equal(cardDiff(n).kind, 'none', String(n));
    assert.equal(cardDiff('up').kind, 'unreadable');
});

test('用户资产 config and overview: the platform\'s day; a type the overview leaves out is not answered, never 0; another day is refused', () => {
    const c = readAssetConfig(CONFIG(DTM));
    assert.deepEqual([c.dtm, c.date, c.types.length, c.types[2]], [DTM, '2026-10-07', 5, { code: 205, name: '新客', key: 'new', recommendCrowdId: 50003, suggestions: 2 }]);
    for (const bad of [{ ...CONFIG(DTM), dtm: '2026-10-07' }, { ...CONFIG(DTM), configs: null }, { ...CONFIG(DTM), configs: [{}] }, null]) assert.throws(() => readAssetConfig(bad), mismatch);
    const o = readAssetOverview(OVERVIEW(DTM), { dtm: DTM });
    assert.deepEqual(Object.keys(o.cards), ['203', '204', '205']);
    assert.deepEqual(o.notAnswered, [206, 207]);
    assert.deepEqual(o.cards[205], { code: 205, key: 'new', title: '新客', value: 17, diff: { raw: '+3', change: 3, kind: 'absolute' } });
    assert.equal(JSON.stringify(o).includes('ZZZ'), false, 'the seller id is not returned');
    assert.throws(() => readAssetOverview(OVERVIEW('20261006'), { dtm: DTM }), mismatch);
    assert.throws(() => readAssetOverview({ dtm: DTM }, { dtm: DTM }), mismatch);
    assert.match(readAssetOverview({ ...OVERVIEW(DTM), user_type_card_info_map: { 203: { value: 'x', diff: '-', title: '了解' } } }, { dtm: DTM }).problems[0], /not a number/);
});

test('用户资产 detail: the page\'s body per type; the answer must be the type, period, day and repeat window asked; trend, 客单 and LTV checked', () => {
    assert.deepEqual(sceneBody({ type: 203, dtm: DTM, period: 30 }), { seller_user_type: 203, dtm: DTM, date_period: 30, ads_type: 'all', diff_length: 30 });
    assert.deepEqual(sceneBody({ type: 205, dtm: DTM, period: 30, rebuy: 180 }), { seller_user_type: 205, dtm: DTM, date_period: 30, ads_type: 'all', diff_length: 30, rebuy_period: 180 });
    assert.equal('rebuy_period' in sceneBody({ type: 206, dtm: DTM, period: 30, rebuy: 180 }), false, 'only 新客 carries the repeat window');
    const asked = { type: 205, period: 30, dtm: DTM, rebuy: 180 };
    const d = readSceneDetail(scene(sceneBody(asked)), asked);
    assert.deepEqual([d.trend.length, d.trend.at(-1), d.checks.trendEnd, d.checks.trendOrder, d.checks.perCustomer, d.checks.ltv], [31, { date: '2026-10-07', value: 17 }, true, true, true, { checked: 1, agree: 1 }]);
    assert.deepEqual(d.pays.map((c) => [c.title, c.value, c.diff.kind]), [['平均复购频次', 1, 'percent'], ['同行平均复购频次', 1.3, 'percent'], ['年支付金额', 2611, 'absolute'], ['年支付人数', 17, 'absolute'], ['新客客单', 153, 'absolute']]);
    assert.equal(JSON.stringify(d).includes('ZZZ'), false);
    for (const [over, what] of [[{ seller_user_type: 204 }, 'type'], [{ date_period: 7 }, 'period'], [{ dtm: '20261006' }, 'day'], [{ rebuy_period: 90 }, 'repeat window']]) {
        assert.throws(() => readSceneDetail({ ...scene(sceneBody(asked)), ...over }, asked), mismatch, what);
    }
    assert.throws(() => readSceneDetail({ ...scene(sceneBody(asked)), total_crowd_trend_list: undefined }, asked), mismatch, 'a missing trend is a changed answer');
    // the trend that ends elsewhere, runs backwards or is too long; the 客单 and the LTV that do not add up
    const t = scene(sceneBody(asked));
    assert.match(readSceneDetail({ ...t, total_crowd_trend_list: t.total_crowd_trend_list.slice(0, -1) }, asked).problems.join('\n'), /not on the statistics day/);
    assert.match(readSceneDetail({ ...t, total_crowd_trend_list: [...t.total_crowd_trend_list].reverse() }, asked).problems.join('\n'), /ascending/);
    assert.match(readSceneDetail({ ...t, total_crowd_trend_list: [{ x_value: '2026-09-01', y_value: 1 }, ...t.total_crowd_trend_list] }, asked).problems.join('\n'), /32 days for a window of 31/);
    // a short period still has a 30-day trend (live: 1, 7 and 30 answered the same 31 days)
    const one = { type: 203, period: 1, dtm: DTM };
    assert.deepEqual(readSceneDetail(scene(sceneBody(one)), one).problems, [], 'a 31-day trend for a 1-day period is the platform\'s window, not a problem');
    assert.match(readSceneDetail({ ...t, pay_info_list: t.pay_info_list.map((c) => (c.card_no === 2 ? { ...c, value: '160' } : c)) }, asked).problems.join('\n'), /新客客单/);
    const ltvOff = structuredClone(t);
    ltvOff.new_user_long_term_value[0].y_money_graph.values[2].value = '900.0';
    assert.match(readSceneDetail(ltvOff, asked).problems.join('\n'), /LTV/);
    // a short history is said, not a problem
    const short = readSceneDetail(scene(sceneBody(asked), { historyDays: 20 }), asked);
    assert.deepEqual([short.problems, short.notes.length], [[], 1]);
    // the empty types: an empty trend, cards with "undefined" changes
    const empty = readSceneDetail(scene(sceneBody({ type: 206, dtm: DTM, period: 30 })), { type: 206, period: 30, dtm: DTM });
    assert.deepEqual([empty.trend, empty.pays.at(-1).diff.kind, 'perCustomer' in empty.checks], [[], 'none', false]);
});

test('内容来源: the page\'s body; the authors and unseen fields withheld without --raw; the type, period, day and source must be the ones asked', () => {
    const asked = { type: 203, period: 30, dtm: DTM, key: '笔记' };
    assert.deepEqual(contentBody({ ...asked, page: 2, size: 10 }), { dtm: DTM, diff_length: 30, seller_user_type: 203, date_period: 30, ads_type: 'all', selected_key: '笔记', page_no: 2, page_size: 10, query_all: false });
    const body = contentBody({ ...asked, page: 1, size: 10 });
    const x = readContentDetail(content(body), asked);
    assert.deepEqual([x.total, x.rows.length, x.withheld], [3, 3, ['content_user_info']]);
    assert.equal(JSON.stringify(x).includes('ZZZ'), false);
    assert.equal(readContentDetail(content(body), asked, { raw: true }).rows[0].content_user_info.user_name, 'AUTHOR-NAME-ZZZ');
    assert.deepEqual(readContentDetail(content(body, { notes: [{ ...note(1), live_id: 'L1', open_flag: true, sku_id: 'S1' }] }), asked).withheld, ['content_user_info'], 'the live and goods rows\' own ids are seen fields');
    const odd = readContentDetail(content(body, { notes: [{ ...note(1), live_room: 'x' }] }), asked);
    assert.deepEqual(odd.withheld, ['content_user_info', 'live_room'], 'a field never seen is withheld by name');
    for (const over of [{ seller_user_type: 204 }, { date_period: 7 }, { dtm: '20261006' }, { ads_type: 'advOnly' }, { total_num: '3' }, { source_content_info_map: {} }]) {
        assert.throws(() => readContentDetail({ ...content(body), ...over }, asked), mismatch, JSON.stringify(over));
    }
});

test('购物粉丝团 readers: booleans strictly; the inner result is the platform\'s verdict', () => {
    assert.deepEqual(readDisplay({ can_display: true, result: { success: true, code: 0 } }, 'EARLY_BIRD_ACTIVITY'), { type: 'EARLY_BIRD_ACTIVITY', label: '早鸟活动', canDisplay: true, message: null });
    assert.throws(() => readDisplay({ can_display: true, result: { success: false, code: 7, message: 'no' } }, 'X'), (e) => e.code === 'PLATFORM_ERROR');
    assert.throws(() => readDisplay({ can_display: 'yes' }, 'X'), mismatch);
    assert.throws(() => readDisplay({ can_display: true, result: {} }, 'X'), mismatch);
    assert.equal(readSwitchType({ has_switch_new_fans_group: false }).hasSwitchNewFansGroup, false);
    assert.throws(() => readSwitchType({}), mismatch);
    assert.throws(() => readBenefitDisplay({ can_display: true }), mismatch, 'every switch must be there');
    assert.deepEqual(SWITCH_QUERY, { group_type: 3, source: 5, is_query: true });
});

test('人群运营: the page\'s query; every crowd of the tab asked; the rule read as JSON; the seller id and the staff only with --raw', () => {
    assert.deepEqual(crowdsQuery({ custom: false }), { custom: false, pageSize: 12, pageNo: 1, version: 10 });
    const data = { recCrowdInfoList: [0, 1].map((i) => crowd(i, false)), count: 2 };
    const x = readCrowds(data, { custom: false });
    assert.deepEqual(x.rows[0].rule, { relation: 'and', children: [{ k: '1001', v: '30', o: 'EQUAL' }] });
    assert.deepEqual([x.rows[0].estimate, x.rows[0].insightStatusName, x.rows[0].createTime], [100, '不可洞察', '2025-10-07 09:20:00']);
    assert.deepEqual(x.withheld, ['createUser', 'sellerId', 'updateUser']);
    assert.equal(JSON.stringify(x).includes('ZZZ'), false);
    assert.equal(readCrowds(data, { custom: false }, { raw: true }).rows[0].sellerId, 'SELLER-ID-ZZZ');
    assert.throws(() => readCrowds(data, { custom: true }), (e) => mismatch(e) && /did not apply/.test(e.message));
    for (const bad of [{ count: 0 }, { recCrowdInfoList: [], count: '0' }, { recCrowdInfoList: [{ name: 'x', custom: false }], count: 1 }, null]) assert.throws(() => readCrowds(bad, { custom: false }), mismatch, JSON.stringify(bad));
    assert.match(readCrowds({ recCrowdInfoList: [{ ...crowd(0, false), baseCondition: '{oops' }], count: 1 }, { custom: false }).problems[0], /not JSON/);
    assert.deepEqual(Object.keys(CROWD_TABS), ['recommended', 'custom']);
});

test('the lists never seen with a row (运营计划, 短信模板): the total; the rows only with --raw', () => {
    const spec = { listField: 'data', totalField: 'totalCount', what: '运营计划' };
    assert.deepEqual(readUnseen({ data: [], totalCount: 0 }, spec), { total: 0, read: 0, rows: null, notes: ['运营计划: no record'] });
    const x = readUnseen({ data: [{ id: 1 }], totalCount: 1 }, spec);
    assert.deepEqual([x.read, x.rows], [1, null]);
    assert.deepEqual(readUnseen({ data: [{ id: 1 }], totalCount: 1 }, spec, { raw: true }).rows, [{ id: 1 }]);
    for (const bad of [{ totalCount: 0 }, { data: [], totalCount: null }, { data: {}, totalCount: 0 }]) assert.throws(() => readUnseen(bad, spec), mismatch);
});

// ════════ the commands ════════

test('user-assets: the page\'s requests in its order — config for yesterday, the overview on the platform\'s day, one detail per type; promotionark signing; the cross-checks', async () => {
    const { out, h, r } = await runWith(userAssetsCmd, {}, {});
    assert.deepEqual(h.seen.map((x) => `${x.method} ${x.pathname}`), [`GET ${PATHS.assetConfig}`, `POST ${PATHS.assetOverview}`, ...Array(5).fill(`POST ${PATHS.sceneDetail}`)]);
    assert.equal(h.seen[0].search, `?dtm=${DTM}&version=10`);
    assert.deepEqual(JSON.parse(h.seen[1].rawBody), { dtm: DTM, diff_length: 30 });
    assert.deepEqual(h.seen.slice(2).map((x) => JSON.parse(x.rawBody)), [203, 204, 205, 206, 207].map((type) => sceneBody({ type, dtm: DTM, period: 30, rebuy: type === 205 ? 180 : undefined })));
    for (const s of h.seen) {
        assert.equal(s.headers['x-s-common'], undefined, 'promotionark sends no X-S-Common');
        assert.ok(s.headers['x-s'] && s.headers['x-t'], s.pathname);
    }
    assert.deepEqual(r.checks, { trendIsOverview: { checked: 3, agree: 3 }, payPeopleIsOverview: { checked: 1, agree: 1 } });
    assert.deepEqual([r.dtm, r.date, r.period, r.overview.notAnswered, r.complete], [DTM, '2026-10-07', 30, [206, 207], true]);
    assert.deepEqual(r.types.map((t) => [t.key, t.recommendCrowdId]), [['acknowledge', 50001], ['interest', 50002], ['new', 50003], ['repeat', 50004], ['lots', 50005]]);
    assert.equal(out.sensitive, false);
    assert.equal(JSON.stringify(out).includes('ZZZ'), false);
});

test('user-assets: says what the pay cards count — the amount with the platform subsidy, refunds after the day of payment not deducted, the same-day full refund left out, a person is a userId', async () => {
    const { r } = await runWith(userAssetsCmd, { type: ['new'] }, {});
    assert.deepEqual(Object.keys(r.payCards), ['amount', 'refunds', 'person', 'day', 'newCustomer', 'reconciliation']);
    assert.match(r.payCards.amount, /payment plus the platform's subsidy.*actualSellerReceiveAmount, not actualPaid/);
    assert.match(r.payCards.refunds, /after the day of payment does not reduce it.*refunded IN FULL on the day it was paid is left out as a whole/);
    assert.match(r.payCards.person, /distinct buyer userId/);
    assert.match(r.payCards.day, /inferred/);
    assert.match(r.payCards.newCustomer, /数据中心.*another definition/);
    assert.match(r.units.money, /platform's subsidy/);
    assert.equal(Object.isFrozen(PAY_SEMANTICS), true);
    assert.deepEqual(r.payCards, PAY_SEMANTICS);
});

test('user-assets: the day is the platform\'s; a trend that is not the overview\'s size, or 年支付人数 that is not the type, is a problem', async () => {
    const { h, r } = await runWith(userAssetsCmd, {}, { dtm: '20261006' });
    assert.equal(JSON.parse(h.seen[1].rawBody).dtm, '20261006', 'the overview and the details use the day the config answered');
    assert.match(r.notes.join('\n'), /asks for 20261007 and the platform answered 20261006/);
    const off = await runWith(userAssetsCmd, { type: ['new'] }, { scene: (b) => ({ ...scene(b), total_crowd_trend_list: scene(b).total_crowd_trend_list.map((p, i, a) => (i === a.length - 1 ? { ...p, y_value: 16 } : p)) }) });
    assert.deepEqual([off.r.checks.trendIsOverview, off.r.complete], [{ checked: 1, agree: 0 }, false]);
    const pay = await runWith(userAssetsCmd, { type: ['new'] }, { scene: (b) => ({ ...scene(b), pay_info_list: scene(b).pay_info_list.map((c) => (c.card_no === 1 ? { ...c, value: '18' } : c)) }) });
    assert.deepEqual(pay.r.checks.payPeopleIsOverview, { checked: 1, agree: 0 });
    assert.match(pay.r.problems.join('\n'), /年支付人数/);
});

test('user-assets options: types, period, repeat window; --contents pages the one type\'s source list and withholds the authors; usage refused before sending', async () => {
    const { h, r } = await runWith(userAssetsCmd, { type: ['new'], period: '365', 'rebuy-period': '90' }, {});
    assert.deepEqual(JSON.parse(h.seen[2].rawBody), { seller_user_type: 205, dtm: DTM, date_period: 365, ads_type: 'all', diff_length: 30, rebuy_period: 90 });
    assert.equal(r.details[0].rebuyPeriod, 90);
    assert.match(r.notes.join('\n'), /33 of 366 days/);
    const c = await runWith(userAssetsCmd, { type: ['acknowledge'], contents: '笔记', 'page-size': '2', all: true }, {});
    assert.deepEqual(c.h.seen.filter((x) => x.pathname === PATHS.contentDetail).map((x) => JSON.parse(x.rawBody).page_no), [1, 2]);
    assert.deepEqual([c.r.content.total, c.r.content.read, c.r.content.complete, c.r.content.withheld], [3, 3, true, ['content_user_info']]);
    assert.equal(JSON.stringify(c.out).includes('ZZZ'), false);
    const raw = await runWith(userAssetsCmd, { type: ['acknowledge'], contents: '笔记', raw: true }, {});
    assert.deepEqual([raw.out.sensitive, raw.r.content.rows[0].content_user_info.user_id], [true, 'AUTHOR-ID-ZZZ']);
    for (const opts of [{ type: ['nobody'] }, { period: '14' }, { 'rebuy-period': '45', type: ['new'] }, { 'rebuy-period': '90', type: ['interest'] }, { contents: '笔记' }, { contents: '视频', type: ['new'] },
        { contents: '笔记', type: ['new', 'interest'] }, { 'page-size': '51', type: ['new'], contents: '笔记' }]) {
        assert.equal((await failsWith(userAssetsCmd, opts, {}, usage)).seen.length, 0, JSON.stringify(opts));
    }
});

test('crowds: the page\'s query for each tab, signed as ark-app-circle; every crowd of the tab; identity withheld', async () => {
    const { out, h, r } = await runWith(crowdsCmd, {}, {});
    assert.equal(h.seen[0].search, '?custom=false&pageSize=12&pageNo=1&version=10');
    const c = decodeXsCommon(h.seen[0].headers['x-s-common']);
    assert.deepEqual([c.x1, c.x3, c.x4, c.x11], ['4.1.5-2', 'ark-app-circle', '0.48.23', 'lite']);
    assert.deepEqual([r.total, r.read, r.complete, r.crowds.map((x) => x.id)], [5, 5, true, [50001, 50002, 50003, 50004, 50005]]);
    assert.deepEqual(r.withheld, ['createUser', 'sellerId', 'updateUser']);
    assert.equal(JSON.stringify(out).includes('ZZZ'), false);
    const custom = await runWith(crowdsCmd, { tab: 'custom' }, {});
    assert.equal(custom.h.seen[0].search, '?custom=true&pageSize=12&pageNo=1&version=10');
    assert.deepEqual([custom.r.total, custom.r.crowds], [0, []]);
    await failsWith(crowdsCmd, { tab: 'custom' }, { crowds: [crowd(0, false)] }, (e) => mismatch(e) && /did not apply/.test(e.message));
    assert.equal((await failsWith(crowdsCmd, { tab: 'mine' }, {}, usage)).seen.length, 0);
});

test('sms-templates: a row (seen once, 2026-10-15) is shown typed and without the account\'s own id; --raw returns it as sent and marks the result sensitive; a row the strict reader refuses is a changed answer', async () => {
    const tpl = { sellerId: 'SELLER-ID-ZZZ', status: 0, id: 'tpl-001', name: 'xhs-test-模板', content: '【店铺】您好 $nickname$ $shortLink$', bizType: 10, createTime: 1792046299000, updateTime: 1792046301000, custom: true };
    const shown = await runWith(smsCmd, {}, { templates: [tpl] });
    assert.deepEqual([shown.r.total, shown.r.read, shown.r.complete, shown.out.sensitive], [1, 1, true, false]);
    assert.deepEqual(shown.r.templates, [{
        id: 'tpl-001', name: 'xhs-test-模板', content: '【店铺】您好 $nickname$ $shortLink$', status: 0, statusName: '待审核', comment: null, riskWords: null,
        bizType: 10, custom: true, createdAt: { epochMs: 1792046299000, beijing: '2026-10-15 14:38:19' }, updatedAt: { epochMs: 1792046301000, beijing: '2026-10-15 14:38:21' },
    }]);
    assert.equal(JSON.stringify(shown.out).includes('SELLER-ID-ZZZ'), false, 'the account\'s own id is not shown');
    assert.deepEqual(shown.r.otherFields, ['sellerId'], 'its name is');
    const raw = await runWith(smsCmd, { raw: true }, { templates: [tpl] });
    assert.deepEqual([raw.r.templates, raw.out.sensitive], [[tpl], true]);
    // a rejected one carries the review's words
    const rejected = await runWith(smsCmd, {}, { templates: [{ ...tpl, status: 2, comment: '含敏感词' }] });
    assert.deepEqual([rejected.r.templates[0].statusName, rejected.r.templates[0].comment], ['已拒绝', '含敏感词']);
    // a row without a name / content / numeric status is not a row of this list
    await failsWith(smsCmd, {}, { templates: [{ id: 'tpl-002', content: 'x', status: 0 }] }, mismatch);
    await failsWith(smsCmd, {}, { templates: [{ id: 'tpl-002', name: 'x', content: 'x', status: '0' }] }, mismatch);
    // none: an empty list
    const none = await runWith(smsCmd, {}, {});
    assert.deepEqual([none.r.total, none.r.templates], [0, []]);
});

// ════════ user-assets --reconcile ════════

const BUYER = (n) => `BUYER-ZZZ-${n}`;
const orderRow = (id, n, paidAt, amount, extra = {}) => ({
    packageId: id, userId: BUYER(n), orderedAt: paidAt, paidAt, actualPaid: amount, actualSellerReceiveAmount: amount, shippingFee: 0, presaleType: 0, totalDepositAmount: 0,
    userInfo: { name: 'RECEIVER-ZZZ', phone: '13800000000', address: 'ADDRESS-ZZZ' }, ...extra,
});
const asRow = (pkg, okAt, fee) => ({ returns_id: `R${pkg}000000`, package_id: pkg, status: 3, return_type: 1, time: 1, skus: [], deadline_for_sort: 0, refund_ok_time: Date.parse(`${okAt.replace(' ', 'T')}+08:00`), refund_fee: fee });
// statistics day 2026-10-07: new customers u1 (10-01), u3 (10-07), u5 (10-05); u2 bought on two days; u4's order was refunded in full five minutes after it was paid
const ORDERS = [
    orderRow('p1', 1, '2026-10-01 10:00:00', 100), orderRow('p2', 2, '2026-10-03 10:00:00', 200), orderRow('p3', 3, '2026-10-07 09:00:00', 50),
    orderRow('p4', 4, '2026-10-07 10:00:00', 60), orderRow('p5', 2, '2026-10-06 10:00:00', 30), orderRow('p6', 5, '2026-10-05 10:00:00', 40),
];
const AFTER_SALES = [asRow('p4', '2026-10-07 10:05:00', 60)];
/**
 * The platform's 新客 answers for the figures `f` ({ trend(date), size, amount, people, average, first, firstAmount }; `size: null` leaves the type out of the overview, `cards: false`
 * answers no pay cards and no long-term value), with the orders and after-sales the command will read; `cfg` overrides anything.
 */
function answering(f, orders, afterSales, cfg = {}) {
    return {
        orders, afterSales,
        overview: (body) => {
            const o = OVERVIEW(body.dtm);
            const map = { ...o.user_type_card_info_map };
            if (f.size === null) delete map[205]; else map[205] = { value: f.size, diff: '+1', title: '新客' };
            return { ...o, user_type_card_info_map: map };
        },
        scene: (body) => {
            const base = scene(body, {});
            if (body.seller_user_type !== 205) return base;
            return {
                ...base,
                total_crowd_trend_list: base.total_crowd_trend_list.map((x) => ({ x_value: x.x_value, y_value: f.trend(x.x_value) })),
                pay_info_list: f.cards === false ? [] : [card('平均复购频次', '1.0', '+0.00%', 4), card('同行平均复购频次', '1.3', '+1.20%', 5), card('年支付金额', String(f.amount), '+10', 3),
                    card('年支付人数', String(f.people), '+1', 1), card('新客客单', String(f.average), '+2', 2)],
                new_user_long_term_value: f.cards === false ? [] : [{ x_value: '2026-10', y_num_graph: { graph_name: '人数（人）', graph_type: 'line', values: [{ value_name: '当月首购新客数', value: String(f.first) }, { value_name: '新客180天复购数', value: '0' }] },
                    y_money_graph: { graph_name: '成交金额（元）', graph_type: 'stackLine', values: [{ value_name: '新客首购金额', value: String(f.firstAmount) }, { value_name: '新客180天复购金额', value: '0' }, { value_name: '新客LTV(首购+复购金额)', value: String(f.firstAmount) }] } }],
            };
        },
        ...cfg,
    };
}
/** The platform's 新客 answers that agree with those orders: 3 people, 190 元, 63 per person, October's first purchases 4 people / 390 元; day by day 1, 2 (u2 on the 3rd), … */
function agreeing(over = {}) {
    const trendOf = { '2026-10-01': 1, '2026-10-02': 1, '2026-10-03': 2, '2026-10-04': 2, '2026-10-05': 3, '2026-10-06': 2, '2026-10-07': 3 };
    return answering({ trend: (d) => over.trend?.[d] ?? trendOf[d] ?? 0, size: 3, amount: over.amount ?? 190, people: over.people ?? 3, average: over.average ?? 63, first: over.first ?? 4, firstAmount: 390 }, ORDERS, AFTER_SALES, over.cfg);
}
/** The platform's answers as the rules give them for these orders and after-sales (so a test varies only the orders): the figures are `derive`'s, the people's average a whole number. */
function agreeingFor(orders, afterSales, cfg = {}) {
    const days = Array.from({ length: 40 }, (_, i) => day(DTM, 39 - i));
    const d = derive({ orders, afterSales, dtm: '2026-10-07', days });
    const byDay = new Map(d.trend.map((t) => [t.date, t.value]));
    return answering({ trend: (x) => byDay.get(x) ?? 0, size: d.size, amount: d.pay.amount, people: d.pay.people, average: Math.floor(d.pay.average), first: d.monthFirst.people, firstAmount: d.monthFirst.amount }, orders, afterSales, cfg);
}

test('user-assets --reconcile: the 新客 figures recomputed from the orders and after-sales agree with the platform\'s; only counts and amounts leave, never a buyer; the orders are asked in windows and the after-sales once', async () => {
    const h = harness(platform(agreeing()));
    const out = await userAssetsCmd.run({ reconcile: true, type: ['new'] }, h.ctx);
    const r = out.result.reconcile;
    assert.deepEqual([out.result.complete, out.result.problems, r.inputsComplete, r.read], [true, [], true, { orders: 6, afterSales: 1 }]);
    assert.deepEqual([r.checked, r.agree, r.unexplained], [7, 7, []], JSON.stringify(r.checks.filter((c) => !c.agree)));
    assert.match(r.verdict, /every one of the 7 figures compared is reproduced/);
    assert.deepEqual(r.derived.counts, { orders: 6, paid: 6, unpaidOrNoPaidTime: 0, withoutBuyer: 0, counted: 5, removedAsFullyRefundedEarly: 1, unreadable: {} });
    assert.deepEqual(r.inputProblems, []);
    // the orders are asked from 365 + 30 + 14 days before the statistics day (the year of the oldest trend day, with a margin), in windows that follow each other to the day itself
    assert.deepEqual(r.window.orderWindows.map((w) => [w.start, w.end]), [['2025-08-24', '2026-02-19'], ['2026-02-20', '2026-08-18'], ['2026-08-19', '2026-10-07']]);
    assert.equal(r.window.lookbackDays, 409);
    assert.deepEqual([r.derived.size, r.derived.pay.people, r.derived.pay.amount, r.derived.monthFirst.people, r.derived.monthFirst.amount], [3, 3, 190, 4, 390]);
    assert.deepEqual(r.derived.unverified, { partialRefundOnPaymentDay: 0, shippingFeeOrders: 0, presaleOrders: 0, depositOrders: 0, zeroPaidOrders: 0, buyersWithMoreThanOnePaymentDay: 1 });
    assert.match(r.unverifiedHere, /partialRefundOnPaymentDay, shippingFeeOrders, presaleOrders, depositOrders, zeroPaidOrders$/);
    assert.equal(r.boundaryNote, 'both boundaries remove the same orders on this data: they cannot be told apart here');
    assert.equal(r.rules.length, 5);
    assert.match(r.inference, /not stated by the platform/);
    const shown = JSON.stringify(out.result);
    for (const secret of ['BUYER-ZZZ', 'RECEIVER-ZZZ', '13800000000', 'ADDRESS-ZZZ']) assert.equal(shown.includes(secret), false, secret);
    // what was asked: the page's requests, then the order windows (oldest first, up to the statistics day), then the after-sales
    const orderReads = h.seen.filter((s) => s.pathname === '/api/edith/fulfillment/order/page').map((s) => JSON.parse(s.rawBody));
    assert.ok(orderReads.length >= 3, 'the year, the trend and a margin: more than one window');
    assert.ok(orderReads.every((b) => b.time_range_list.length === 1 && b.page_size === 100));
    const starts = orderReads.map((b) => b.time_range_list[0].start_time);
    assert.deepEqual([...starts].sort((a, b) => a - b), starts, 'oldest window first');
    assert.equal(h.seen.filter((s) => s.pathname === '/api/edith/after-sales/returns/v3').length, 1);
    assert.equal(h.seen.every((s) => s.method === 'GET' || ['/api/edith/fulfillment/order/page', PATHS.assetOverview, PATHS.sceneDetail].includes(s.pathname)), true, 'the only POSTs are the page\'s own reads');
    const state = h.seen.find((s) => s.pathname === '/api/edith/fulfillment/order/page');
    assert.equal(decodeXsCommon(state.headers['x-s-common']).x3, SIGN_PROFILES.fulfillmentorderark.appId, 'signed as the order frontend, not the user one');
});

test('user-assets --reconcile: a figure the rules do not reproduce is reported as unexplained — not a failure of the run, and not hidden', async () => {
    // the page's own cards stay consistent with each other (the people equal the size, the average is the amount per person), so only the reconciliation can see the difference
    const h = harness(platform(agreeing({ trend: { '2026-10-04': 9 }, amount: 250, average: 83, first: 5 })));
    const out = await userAssetsCmd.run({ reconcile: true }, h.ctx);
    const r = out.result.reconcile;
    assert.deepEqual(out.result.problems, [], 'a difference is a finding, not a read problem');
    assert.equal(out.result.complete, true);
    assert.deepEqual(r.unexplained, ['trend (人数, day by day)', '年支付金额 (元)', '新客客单 (元)', '2026-10 当月首购新客数']);
    assert.deepEqual(r.checks[0].differing, [{ date: '2026-10-04', platform: 9, derived: 2 }]);
    assert.equal(r.verdict, 'unexplained: trend (人数, day by day); 年支付金额 (元); 新客客单 (元); 2026-10 当月首购新客数');
    assert.deepEqual([r.checked, r.agree], [7, 3]);
    assert.deepEqual(r.checks.filter((c) => c.agree).map((c) => c.name), ['新客 size on the statistics day', '年支付人数', '2026-10 新客首购金额 (元)']);
    // the derived side is the orders', whatever the platform said
    assert.deepEqual([r.derived.size, r.derived.pay.amount, r.derived.monthFirst.people], [3, 190, 4]);
});

const manyOrders = (n) => Array.from({ length: n }, (_, i) => orderRow(`q${i}`, 1000 + i, '2026-10-01 10:00:00', 10));

test('user-assets --reconcile: a window of more than one page is read page by page to its total; a window beyond the page limit is said not to be read to its end; an order the windows share is counted once', async () => {
    const pages = harness(platform(agreeing({ cfg: { orders: manyOrders(130) } })));
    const out = await userAssetsCmd.run({ reconcile: true, type: ['new'] }, pages.ctx);
    assert.deepEqual([out.result.reconcile.inputsComplete, out.result.reconcile.read.orders], [true, 130]);
    const asked = pages.seen.filter((s) => s.pathname === '/api/edith/fulfillment/order/page').map((s) => JSON.parse(s.rawBody).page_no);
    assert.deepEqual(asked, [1, 1, 1, 2], 'two quiet windows one page each, the busy one two pages (100 + 30)');
    // more orders than the page limit allows in one window: the read stops at the limit and says so — it is not quietly cut
    const capped = harness(platform(agreeing({ cfg: { orders: manyOrders(10_001) } })));
    const c = await userAssetsCmd.run({ reconcile: true, type: ['new'] }, capped.ctx);
    assert.equal(c.result.reconcile.inputsComplete, false);
    assert.equal(c.result.reconcile.read.orders, 10_000);
    assert.ok(c.result.problems.some((p) => /--reconcile: orders 2026-08-19\.\.2026-10-07: read 10000 of 10001/.test(p)), c.result.problems.join('\n'));
    assert.equal(capped.seen.filter((s) => s.pathname === '/api/edith/fulfillment/order/page' && JSON.parse(s.rawBody).page_no > 100).length, 0, 'no page beyond the limit is asked');
    // a platform that answers every window with the same orders: one row each, not one per window
    const shared = harness(platform(agreeing({ cfg: { ordersIgnoreWindow: true } })));
    const s = await userAssetsCmd.run({ reconcile: true, type: ['new'] }, shared.ctx);
    assert.deepEqual([s.result.reconcile.read.orders, s.result.reconcile.derived.counts.orders, s.result.reconcile.agree], [6, 6, 7]);
});

test('user-assets --reconcile: after-sales that are not read to their end make the comparison unreliable; orders the rules cannot read and paid orders without a buyer are said, not guessed', async () => {
    const shortAfterSales = harness(platform(agreeing({ cfg: { afterSalesTotal: 5 } })));
    const a = await userAssetsCmd.run({ reconcile: true, type: ['new'] }, shortAfterSales.ctx);
    assert.equal(a.result.reconcile.inputsComplete, false);
    assert.ok(a.result.problems.some((p) => /^--reconcile: after-sales: read 1 of 5/.test(p)), a.result.problems.join('\n'));
    assert.equal(a.result.complete, false);
    assert.equal(a.result.reconcile.verdict, '7 figures compared, none unexplained — the orders or after-sales were not read to their end', 'agreeing figures on unfinished inputs are not called reproduced');
    const bad = [...ORDERS, { ...orderRow('p7', 6, '2026-10-02 10:00:00', 5), shippingFee: 'free' }, { ...orderRow('p8', 7, '2026-10-02 11:00:00', 5), userId: '' }];
    const h = harness(platform(agreeing({ cfg: { orders: bad } })));
    const out = await userAssetsCmd.run({ reconcile: true, type: ['new'] }, h.ctx);
    const r = out.result.reconcile;
    assert.deepEqual(r.inputProblems, ['order fields that are not what the rules read (shippingFee ×1)', '1 paid orders carry no buyer id']);
    assert.deepEqual([r.inputsComplete, r.derived.counts.unreadable, r.derived.counts.withoutBuyer], [true, { shippingFee: 1 }, 1]);
    assert.equal(out.result.complete, false);
    assert.ok(out.result.problems.includes('--reconcile: order fields that are not what the rules read (shippingFee ×1); 1 paid orders carry no buyer id — the comparison is not reliable'), out.result.problems.join('\n'));
    assert.match(r.verdict, / — order fields that are not what the rules read \(shippingFee ×1\); 1 paid orders carry no buyer id$/);
    assert.equal(r.verdict.startsWith('every one'), false, 'never "reproduced" on inputs that could not be read');
});

test('user-assets --reconcile: an order refunded in full across midnight is what separates the two boundaries; one that falls outside every window separates them without moving a figure', async () => {
    const across = [...ORDERS, orderRow('p7', 6, '2026-10-02 23:55:00', 20)];
    const acrossSales = [...AFTER_SALES, asRow('p7', '2026-10-03 00:05:00', 20)];
    const a = await runWith(userAssetsCmd, { reconcile: true, type: ['new'] }, agreeingFor(across, acrossSales));
    assert.deepEqual([a.r.reconcile.checked, a.r.reconcile.agree], [7, 7], 'the answers are the same-Beijing-day reading');
    assert.deepEqual(a.r.reconcile.boundaries.map((b) => [b.boundary, b.removed, b.agree < b.checked]), [['sameBeijingDay', 1, false], ['within30Minutes', 2, true]]);
    assert.equal(a.r.reconcile.boundaryNote, 'the boundaries remove different orders and the figures differ: sameBeijingDay agrees with more of the platform\'s figures (7 of 7)');
    // an old order (outside the year of every day asked) refunded across midnight: removed by one reading only, and no figure moves
    const old = [...ORDERS, orderRow('p8', 7, '2025-09-01 23:55:00', 20)];
    const oldSales = [...AFTER_SALES, asRow('p8', '2025-09-02 00:05:00', 20)];
    const b = await runWith(userAssetsCmd, { reconcile: true, type: ['new'] }, agreeingFor(old, oldSales));
    assert.deepEqual(b.r.reconcile.boundaries.map((x) => [x.boundary, x.removed, x.agree]), [['sameBeijingDay', 1, 7], ['within30Minutes', 2, 7]]);
    assert.equal(b.r.reconcile.boundaryNote, 'the boundaries remove different orders, but every figure compared comes out the same either way: they cannot be told apart here');
});

test('user-assets --reconcile: only the trend compared is still a comparison; no trend at all is said and no order is asked for', async () => {
    const only = await runWith(userAssetsCmd, { reconcile: true, type: ['new'] }, answering({ trend: (d) => ({ '2026-10-07': 3, '2026-10-06': 2 }[d] ?? ({ '2026-10-05': 3, '2026-10-04': 2, '2026-10-03': 2, '2026-10-02': 1, '2026-10-01': 1 }[d] ?? 0)), size: null, cards: false }, ORDERS, AFTER_SALES));
    assert.deepEqual([only.r.reconcile.checked, only.r.reconcile.agree, only.r.reconcile.unexplained], [1, 1, []]);
    assert.match(only.r.reconcile.verdict, /^every one of the 1 figures compared is reproduced/);
    // one day of trend is a trend to compare: it is not "no trend"
    const oneDay = await runWith(userAssetsCmd, { reconcile: true, type: ['new'] }, { ...agreeing(), scene: (body) => ({ ...scene(body, {}), ...(body.seller_user_type === 205 ? { total_crowd_trend_list: [{ x_value: '2026-10-07', y_value: 3 }], pay_info_list: [], new_user_long_term_value: [] } : {}) }) });
    assert.deepEqual([oneDay.r.reconcile.checked, oneDay.r.reconcile.checks[0].checked], [2, 1]);
    const none = harness(platform({ ...agreeing(), scene: (body) => ({ ...scene(body, {}), ...(body.seller_user_type === 205 ? { total_crowd_trend_list: [] } : {}) }) }));
    const out = await userAssetsCmd.run({ reconcile: true, type: ['new'] }, none.ctx);
    assert.equal('reconcile' in out.result, false);
    assert.ok(out.result.problems.includes('--reconcile: the platform answered no daily trend for 新客, so there is nothing to hold the orders against'), out.result.problems.join('\n'));
    assert.equal(out.result.complete, false);
    assert.equal(none.seen.some((s) => s.pathname === '/api/edith/fulfillment/order/page' || s.pathname === '/api/edith/after-sales/returns/v3'), false, 'nothing about orders is asked when there is nothing to hold them against');
});

test('user-assets --reconcile: orders that are not read to their end make the comparison unreliable and say so; the type must be asked for; nothing is sent when it is not', async () => {
    const short = harness(platform(agreeing({ cfg: { orderTotal: 50 } })));
    const out = await userAssetsCmd.run({ reconcile: true, type: ['new'] }, short.ctx);
    assert.equal(out.result.reconcile.inputsComplete, false);
    assert.equal(out.result.complete, false);
    assert.ok(out.result.problems.some((p) => /--reconcile: orders .*read 6 of 50/.test(p) || /--reconcile: orders/.test(p)), out.result.problems.join('\n'));
    assert.match(out.result.reconcile.verdict, /not read to their end/);
    const none = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => userAssetsCmd.run({ reconcile: true, type: ['acknowledge'] }, none.ctx), (e) => usage(e) && /--reconcile recomputes the 新客 figures/.test(e.message));
    assert.equal(none.seen.length, 0);
    // without the flag nothing about orders is asked
    const plain = harness(platform({}));
    const p = await userAssetsCmd.run({ type: ['new'] }, plain.ctx);
    assert.equal('reconcile' in p.result, false);
    assert.equal(plain.seen.some((s) => s.pathname.includes('fulfillment') || s.pathname.includes('after-sales')), false);
});

test('sms-templates: sensitive and warned only for --raw with rows; --page-size is at most 50', async () => {
    const tpl = { sellerId: 'SELLER-ID-ZZZ', status: 1, id: 'tpl-001', name: 'xhs-test-模板', content: '内容 $shortLink$', bizType: 10, createTime: 1792046299000, updateTime: 1792046299000, custom: true };
    const go = async (opts, templates) => {
        const h = harness(platform({ templates }));
        const out = await smsCmd.run(opts, h.ctx);
        return { out, raws: h.notes.filter((n) => /^\[RAW\]/.test(n)).length };
    };
    const plain = await go({}, [tpl]);
    assert.deepEqual([plain.out.sensitive, plain.raws], [false, 0]);
    const raw = await go({ raw: true }, [tpl]);
    assert.deepEqual([raw.out.sensitive, raw.raws], [true, 1]);
    const rawNone = await go({ raw: true }, []);
    assert.deepEqual([rawNone.out.sensitive, rawNone.raws, rawNone.out.result.templates], [false, 0, []]);
    assert.equal((await go({ 'page-size': '50' }, [])).out.result.total, 0);
    await assert.rejects(() => go({ 'page-size': '51' }, []), usage);
});

test('operation-plans and sms-templates: the pages\' queries and signing; the plans, never seen with a row, are withheld without --raw', async () => {
    const p = await runWith(plansCmd, {}, {});
    assert.equal(p.h.seen[0].search, '?page=1&size=10&activityType=0&from=ark');
    assert.equal(decodeXsCommon(p.h.seen[0].headers['x-s-common']).x3, 'ark-app-circle');
    assert.deepEqual([p.r.total, p.r.plans], [0, null]);
    const pr = await runWith(plansCmd, { raw: true }, { plans: [{ id: 'P1' }] });
    assert.deepEqual([pr.r.plans, pr.out.sensitive], [[{ id: 'P1' }], true]);
    const pw = await runWith(plansCmd, {}, { plans: [{ id: 'P1' }] });
    assert.deepEqual([pw.r.plans, pw.r.withheld, pw.out.sensitive], [null, 1, false]);
    const s = await runWith(smsCmd, {}, {});
    assert.equal(s.h.seen[0].search, '?pageNo=1&pageSize=20&name=&custom=true&from=ark');
    const sc = decodeXsCommon(s.h.seen[0].headers['x-s-common']);
    assert.deepEqual([sc.x3, sc.x4], ['ark', SIGN_PROFILES.ark.appVersion]);
    assert.match(s.r.notes.join('\n'), /deduction records .* not read/);
});

test('fan-group: the four page requests, switch_type only in its query form; each inner verdict checked', async () => {
    const { h, r } = await runWith(fanGroupCmd, {}, {});
    assert.deepEqual(h.seen.map((x) => [x.pathname, JSON.parse(x.rawBody)]), [
        [PATHS.display, { create_source: 'ARK', type: 'EARLY_BIRD_ACTIVITY' }], [PATHS.display, { create_source: 'ARK', type: 'EXCLUSIVE_DISCOUNT' }], [PATHS.benefitDisplay, {}],
        [PATHS.switchType, { group_type: 3, source: 5, is_query: true }],
    ]);
    assert.deepEqual(r.displays.map((d) => d.canDisplay), [true, false]);
    assert.equal(r.groupType.hasSwitchNewFansGroup, false);
    await failsWith(fanGroupCmd, {}, { displayFails: true }, (e) => e.code === 'PLATFORM_ERROR');
});

test('everything the user commands send is a read; nothing creates a crowd, plan or template, sends a message or switches the fan group', async () => {
    const seen = [];
    for (const [cmd, opts] of [[userAssetsCmd, {}], [userAssetsCmd, { type: ['acknowledge'], contents: '笔记' }], [crowdsCmd, {}], [crowdsCmd, { tab: 'custom' }], [plansCmd, {}], [smsCmd, {}], [fanGroupCmd, {}]]) {
        seen.push(...(await runWith(cmd, opts, {})).h.seen);
    }
    for (const s of seen) assert.ok(isReadRequest(s.method, s.pathname, s.rawBody), `${s.method} ${s.pathname}`);
    assert.deepEqual([...new Set(seen.map((s) => s.pathname))].sort(), Object.values(PATHS).sort(), 'exactly the endpoints listed in src/ark/users.mjs');
    assert.deepEqual([...new Set(seen.filter((s) => s.method === 'GET').map((s) => s.pathname))].sort(), [PATHS.assetConfig, PATHS.crowds, PATHS.plans, PATHS.smsTemplates].sort(), 'the lists that share a path with a create are only ever read with GET');
});

test('through the CLI: bad options exit 2 without touching the browser; the five commands are listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['user-assets', '--period', '2'], ['crowds', '--tab', 'x'], ['user-assets', '--contents', '笔记']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        assert.equal(chrome.count(), 0);
        const help = await cli(['--help'], {});
        for (const c of ['user-assets', 'fan-group', 'crowds', 'operation-plans', 'sms-templates']) assert.match(help.stdout, new RegExp(`\\n  ${c} `));
    } finally { await chrome.close(); }
});

test('the crm paths are three frontends\' and each is signed as its own by path (api and probe choose by path); an unlisted crm path is a guess, said so', () => {
    const expected = {
        assetConfig: 'promotionark', assetOverview: 'promotionark', sceneDetail: 'promotionark', contentDetail: 'promotionark', display: 'promotionark', benefitDisplay: 'promotionark',
        switchType: 'promotionark', crowds: 'ark-app-circle', plans: 'ark-app-circle', smsTemplates: 'ark',
    };
    for (const [k, app] of Object.entries(expected)) assert.deepEqual(profileForPath(PATHS[k]), { appId: app, guessed: false }, k);
    assert.deepEqual(profileForPath('/api/edith/crm/crowd/insight_result'), { appId: 'promotionark', guessed: false });
    assert.deepEqual(profileForPath('/api/edith/crm/crowd'), { appId: 'ark-app-circle', guessed: false }, 'the crowd create / delete path is the 人群运营 page\'s (its writes are registered in src/write-guard.mjs)');
    assert.deepEqual(profileForPath('/api/edith/crm/crowd_estimate'), { appId: 'ark-app-circle', guessed: false });
    assert.equal(profileForPath('/api/edith/crm/sms_template_x').appId, 'ark', 'the other crm families keep their own');
});
