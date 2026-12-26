// The 营销工具 commands against a simulated platform (docs/VALIDATION.md §二十二). The simulation copies behaviours seen on the real
// platform — including the awkward ones — and each can be switched on: a filter it silently ignores, an unknown id answered ok
// with all-zero data, a list left out at total 0, an inner failure under an outer success. What is asserted is what the
// command would send (method, path, query, body, signing headers) and what it returns or refuses.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HttpTransport } from '../src/http.mjs';
import { normalizeSession } from '../src/session.mjs';
import { decodeXsCommon } from '../src/sign.mjs';
import { addDays, beijingDayEnd, beijingDayStart, todayInShanghai } from '../src/dates.mjs';
import * as promotionTools from '../src/commands/promotion-tools.mjs';
import * as coupons from '../src/commands/coupons.mjs';
import * as coupon from '../src/commands/coupon.mjs';
import * as promotions from '../src/commands/promotions.mjs';
import * as promotionGroups from '../src/commands/promotion-groups.mjs';
import * as liveFlash from '../src/commands/live-flash.mjs';
import * as shareGift from '../src/commands/share-gift.mjs';
import * as activitySignup from '../src/commands/activity-signup.mjs';

const SELLER = 'SELLER-ID-0123456789';
const session = normalizeSession({ cookie: 'a1=A1VALUE0123456789abc', a1: 'A1VALUE0123456789abc', b1: 'B1FINGERPRINT0123456', accessToken: 'AT-TOKEN0123456789' });
const ok = (data) => ({ code: 0, success: true, msg: 'ok', data });
const wrapped = (data) => ok({ success: true, code: 0, data });   // mkt: an inner success/code/data
const T1 = 'c0ffee00c0ffee00c0ffee01';
const T2 = 'c0ffee00c0ffee00c0ffee02';
const T3 = 'c0ffee00c0ffee00c0ffee03';
const UNKNOWN = '000000000000000000000000';
const SUB = 'b0b0b0b0b0b0b0b0b0b0b001';
const ACT = 'a0a0a0a0a0a0a0a0a0a0a001';

function harness(handler) {
    const seen = [];
    const notes = [];
    const ctx = {
        env: {},
        note: (m) => notes.push(m),
        transportFactory: () => new HttpTransport({
            session,
            send: async (r) => {
                const u = new URL(r.url);
                const rec = { method: r.method, path: u.pathname.replace('/api/edith/', ''), search: u.search, query: Object.fromEntries(u.searchParams), body: r.body ? JSON.parse(r.body) : null, headers: r.headers };
                seen.push(rec);
                const a = handler(rec);
                return { statusCode: a.status ?? 200, headers: {}, body: JSON.stringify(a.body ?? a) };
            },
        }),
    };
    return { ctx, seen, notes };
}
const decoded = (rec) => decodeURIComponent(`${rec.path}${rec.search}`);
const signed = (rec) => ['x-s', 'x-t', 'x-s-common', 'authorization'].filter((h) => h in rec.headers);
const x3 = (rec) => decodeXsCommon(rec.headers['x-s-common']).x3;

// ── the simulated coupon platform ──

function couponRow({ id = T1, name = 'Spring Coupon', status = 3, channel = 57, claim = [1780000000, 1780172800], use = [1780000000, 1780172800] } = {}) {
    return {
        basic_info: { template_id: id, template_name: name, activity_name: name, coupon_type: 1, display_status: status, promotion_channel: channel, promotion_channel_name: `channel ${channel}`, item_id: 'ITEM01', long_time_valid: false,
            claim_time_config: { claim_start_ts_second: claim[0], claim_end_ts_second: claim[1] }, use_time_config: { use_time_type: 1, use_start_ts_second: use[0], use_end_ts_second: use[1], valid_seconds_after_claim: 0 }, seller_id: SELLER, sender_id: 'SND' },
        discount_info: { discount_type: 0, discount_amount_fen: 500, threshold_amount_fen: 2000, cost_bearer: 1, platform_bear_cost_ratio: 0 },
        claim_limit: { claim_member_limit_type: 1, claim_amount_info: { claimed_amount: 7, total_stock: -1, day_stock: -1 } },
        use_limit: { use_member_limit_type: 1, product_use_limit: { seller_id: SELLER, item_id: 'ITEM01' } },
        create_info: { creator_id: 'CREATOR-ID', creator_name: 'Some Person', finish_operator_name: 'Other Person', department_id: 9, create_ts_second: 1779900000 },
    };
}

/** The coupon list the way the real platform answers it, with switches for the ways it can misbehave. */
function couponPlatform({ rows = [couponRow()], ignore = [], extra = {} } = {}) {
    return (rec) => {
        const p = rec.path;
        if (p === 'coupon/templates/v2' && rec.method === 'GET') {
            const q = rec.query;
            let list = rows;
            if (q.template_ids && !ignore.includes('template_ids')) { const ids = q.template_ids.split(','); list = list.filter((r) => ids.includes(r.basic_info.template_id)); }
            if (q.promotion_channels && !ignore.includes('channel')) { const ch = q.promotion_channels.split(',').map(Number); list = list.filter((r) => ch.includes(r.basic_info.promotion_channel)); }
            if (q.display_status && !ignore.includes('status') && [1, 2, 3, 4].includes(Number(q.display_status))) list = list.filter((r) => r.basic_info.display_status === Number(q.display_status));
            if (q.activity_name && !ignore.includes('name')) list = list.filter((r) => r.basic_info.activity_name.includes(q.activity_name));
            const size = Number(q.page_size ?? 10);
            const page = Math.max(1, Number(q.page ?? 1));
            return ok({ templates: list.slice((page - 1) * size, page * size), total_count: list.length, ...extra });
        }
        if (p === 'mkt/query_activity_status_count') return wrapped({ data: [], ...{} }) && ok({ success: true, data: [{ activity_biz_type: 'COUPON', status_counts: [{ status_desc: '全部状态', status_value: '', count: rows.length }, { status_desc: '领取中', status_value: '2', count: 0 }, { status_desc: '已结束', status_value: '3', count: rows.length }] }] });
        if (p === 'coupon/promotion_channels') return ok({ groups: [{ title: 'g', indicators: [{ promotion_channel: 57, promotion_channel_name: 'c57', enable: true, promotion_channel_type: 1, types: [0], description: 'd', benefit_description: 'b' }] }] });
        if (p === 'mkt/tool_list') return wrapped(TOOL_LIST);
        throw new Error(`unexpected request ${rec.method} ${p}`);
    };
}

const TOOL_LIST = {
    tool_groups: [
        { group_code: 'conversion', group_name: '提升转化', order: 1, tools: [
            { tool_key: 'base_coupon', tool_name: '基础优惠券', configured: false, tag: '', manage_url: '/app-promotion/promotion-tools/coupon/home?tab=manage&channel=1001&fromPage=promotion_tools' },
            { tool_key: 'fans_coupon', tool_name: '粉丝专享券', configured: false, manage_url: '/app-promotion/promotion-tools/coupon/home?tab=manage&channel=20&fromPage=promotion_tools' },
            { tool_key: 'single_price', tool_name: '单品特价', configured: false, tag: 't', manage_url: '/app-promotion/single-item-special-price/list' },
            { tool_key: 'live_flash', tool_name: '直播间秒杀', configured: false, manage_url: '/app-promotion/live-flash-sale' },
            { tool_key: 'installment', tool_name: '分期免息', configured: false, manage_url: '/ark/promotion/fenqi/index/2' },
        ] },
    ],
    recommend_tools: [{ tool_key: 'single_price', tool_name: '单品特价', tag: 'x' }],
};

// ════════ promotion-tools ════════

test('promotion-tools: the catalog, its families, and only GETs signed as promotionark (no X-S-Common)', async () => {
    const { ctx, seen } = harness((rec) => (rec.path === 'mkt/tool_list' ? wrapped(TOOL_LIST) : rec.path === 'mkt/activity_type_list' ? ok([{ activityTypeName: '单品特价', activityTypeCode: 'itemSpecialOffer' }])
        : ok({ response: { success: true, msg: '', code: 0 }, mktToolInfos: [{ toolGroupCode: 'g', toolGroupName: 'G', order: 1, icon: 'i', description: 'd', mktTools: [{ toolCode: 'single_new', toolName: 'N', disable: false, order: 1, preview: { title: 't' }, bgColor: 'c' }] }] })));
    const out = await promotionTools.run({ types: true, portal: true }, ctx);
    assert.deepEqual(seen.map((r) => `${r.method} ${r.path}`), ['GET mkt/tool_list', 'GET mkt/activity_type_list', 'GET mkt/portal/tools']);
    for (const r of seen) { assert.deepEqual(signed(r), ['x-s', 'x-t', 'authorization'], r.path); }
    assert.equal(out.result.toolCount, 5);
    const byKey = Object.fromEntries(out.result.groups.flatMap((g) => g.tools).map((t) => [t.tool_key, t]));
    assert.equal(byKey.base_coupon.command, 'coupons --tool base_coupon');
    assert.deepEqual(byKey.fans_coupon.channels, [20]);
    assert.equal(byKey.installment.command, null);
    assert.ok(out.result.families.some((f) => f.family === 'coupon-center' && f.shared && f.tools.length === 2));
    assert.deepEqual(out.result.activityTypes, [{ code: 'itemSpecialOffer', name: '单品特价' }]);
    assert.deepEqual(out.result.portal, [{ group_code: 'g', group_name: 'G', order: 1, tools: [{ toolCode: 'single_new', toolName: 'N', disable: false, order: 1 }] }], 'only the public fields of the legacy portal');
});

test('promotion-tools: --group filters; an unknown group is refused with the known ones; a broken answer is not a catalog', async () => {
    const good = harness((rec) => wrapped(TOOL_LIST));
    const out = await promotionTools.run({ group: 'conversion' }, good.ctx);
    assert.equal(out.result.toolCount, 5);
    await assert.rejects(() => promotionTools.run({ group: 'nope' }, harness(() => wrapped(TOOL_LIST)).ctx), (e) => e.code === 'USAGE' && /conversion/.test(e.hint));
    await assert.rejects(() => promotionTools.run({}, harness(() => wrapped({ recommend_tools: [] })).ctx), (e) => e.code === 'SCHEMA_MISMATCH');
    await assert.rejects(() => promotionTools.run({}, harness(() => ok({ success: false, code: 500, msg: '服务异常', data: null })).ctx), (e) => e.code === 'PLATFORM_ERROR' && /服务异常/.test(e.message), 'an inner failure under an outer success');
    await assert.rejects(() => promotionTools.run({ portal: true }, harness((rec) => (rec.path === 'mkt/tool_list' ? wrapped(TOOL_LIST) : ok({ response: { success: true } }))).ctx), (e) => e.code === 'SCHEMA_MISMATCH', 'a portal answer without its groups');
});

// ════════ coupons ════════

test('coupons: with no filter the request is the 优惠券中心 page\'s, and the result keeps its old shape', async () => {
    const { ctx, seen } = harness(couponPlatform());
    const out = await coupons.run({}, ctx);
    assert.equal(seen.length, 1);
    assert.deepEqual(seen[0].query, { page: '1', page_size: '20' });
    assert.deepEqual(signed(seen[0]), ['x-s', 'x-t', 'authorization']);
    assert.deepEqual([out.result.total, out.result.read, out.result.complete], [1, 1, true]);
    assert.deepEqual(out.result.filtersChecked, []);
    assert.equal(out.result.coupons[0].template_id, T1);
    assert.equal(out.result.coupons[0].discount_amount_fen, 500);
    assert.deepEqual(out.result.units.amounts, '分');
    assert.equal(JSON.stringify(out.result).includes('Some Person'), false, 'no creator names by default');
    assert.equal(JSON.stringify(out.result).includes(SELLER), false);
    assert.equal(out.sensitive, false);
});

test('coupons: filters go out as the 券管理 page sends them, and the rows are checked against them', async () => {
    const h = harness(couponPlatform({ rows: [couponRow({ id: T1, name: 'Spring Coupon', status: 3, channel: 57 }), couponRow({ id: T2, name: 'Autumn Coupon', status: 2, channel: 1001 })] }));
    const out = await coupons.run({ channel: ['57'], status: '3', name: 'Spring', 'page-size': '10' }, h.ctx);
    assert.deepEqual(h.seen[0].query, { page: '1', page_size: '10', activity_name: 'Spring', promotion_channels: '57', display_status: '3' });
    assert.deepEqual(out.result.filtersChecked.map((e) => [e.filter, e.verdict, e.rows_checked, e.rows_unverifiable]), [['status', 'verified', 1, 0], ['channel', 'verified', 1, 0], ['name', 'verified', 1, 0]]);
    assert.deepEqual(out.result.coupons.map((c) => c.template_id), [T1]);
    assert.deepEqual(out.result.filters.channels, [57]);
    const empty = await coupons.run({ channel: ['1001'], status: '3' }, harness(couponPlatform()).ctx);
    assert.deepEqual([empty.result.total, empty.result.read, empty.result.complete, empty.result.stop], [0, 0, true, 'empty-page'], 'a filter the platform did apply and found nothing for is a real empty result');
    // …but nothing was checked, and the result says so: an ignored filter would have answered the same
    assert.deepEqual(empty.result.filtersChecked.map((e) => [e.filter, e.verdict, e.rows_checked, e.unverifiable.map((u) => u.reason)]), [['status', 'unverified', 0, ['no_rows']], ['channel', 'unverified', 0, ['no_rows']]]);
    assert.match(empty.result.filtersChecked[0].unverifiable[0].detail, /ignored .* real empty result/);
});

test('coupons: a filter the platform silently ignores is an error, not a smaller list', async () => {
    const rows = [couponRow({ id: T1, name: 'Spring Coupon', status: 3, channel: 57 })];
    for (const [ignore, opts, what] of [
        [['status'], { status: '2' }, /--status 2/],
        [['channel'], { channel: ['1001'] }, /--channel 1001/],
        [['template_ids'], { 'template-id': [T2] }, /--template-id/],
        [['name'], { name: 'zzz' }, /--name/],
    ]) {
        await assert.rejects(() => coupons.run(opts, harness(couponPlatform({ rows, ignore })).ctx), (e) => e.code === 'SCHEMA_MISMATCH' && what.test(e.message), JSON.stringify(opts));
    }
    // the same filters against a platform that applies them are fine
    for (const opts of [{ status: '3' }, { channel: ['57'] }, { 'template-id': [T1] }, { name: 'Spring' }]) await coupons.run(opts, harness(couponPlatform({ rows })).ctx);
});

test('coupons: a row outside the asked claim window is refused; one that overlaps is not', async () => {
    const rows = [couponRow({ claim: [Math.floor(beijingDayStart('2026-09-05') / 1000), Math.floor(beijingDayEnd('2026-09-20') / 1000)] })];
    const good = harness(couponPlatform({ rows }));
    const out = await coupons.run({ 'claim-from': '2026-09-01', 'claim-to': '2026-09-29' }, good.ctx);
    assert.deepEqual(out.result.filtersChecked.map((e) => [e.filter, e.strength, e.verdict, e.rows_checked]), [['claim window', 'disjoint-only', 'partial', 1]], 'a weaker rule is never reported as verified');
    assert.equal(good.seen[0].query.claim_start_ts_second, String(Math.floor(beijingDayStart('2026-09-01') / 1000)));
    assert.equal(good.seen[0].query.claim_end_ts_second, String(Math.floor(beijingDayEnd('2026-09-29') / 1000)));
    await assert.rejects(() => coupons.run({ 'claim-from': '2026-11-01', 'claim-to': '2026-11-09' }, harness(() => ok({ templates: rows, total_count: 1 })).ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /claim window/.test(e.message));
});

test('coupons: rows that cannot be checked are returned, and filtersChecked says which filter, which rows and why', async () => {
    // a platform that ignores the status filter answers rows that may lack the field: not an error, but not "checked" either
    const noStatus = couponRow({ id: T2, name: 'Autumn Coupon' });
    delete noStatus.basic_info.display_status;
    const rows = [couponRow({ id: T1, status: 3 }), noStatus];
    const out = await coupons.run({ status: '3' }, harness(couponPlatform({ rows, ignore: ['status'] })).ctx);
    assert.deepEqual(out.result.coupons.map((c) => c.template_id), [T1, T2], 'both rows come back');
    const [e] = out.result.filtersChecked;
    assert.deepEqual([e.filter, e.verdict, e.rows_checked, e.rows_unverifiable], ['status', 'partial', 1, 1]);
    assert.deepEqual(e.unverifiable, [{ reason: 'field_missing', detail: 'basic_info.display_status is absent', rows: 1 }]);
    // a row that has the field and does not satisfy the filter is still an error next to it
    const wrong = [couponRow({ id: T1, status: 2 }), noStatus];
    await assert.rejects(() => coupons.run({ status: '3' }, harness(couponPlatform({ rows: wrong, ignore: ['status'] })).ctx), (x) => x.code === 'SCHEMA_MISMATCH' && /--status 3/.test(x.message));
});

test('coupons: a coupon valid N days after each claim, a long-term coupon and a row with no window are listed as unchecked on the use window', async () => {
    const relative = couponRow({ id: T1 });
    relative.basic_info.use_time_config = { use_time_type: 2, valid_seconds_after_claim: 86400 };
    const longTerm = couponRow({ id: T2 });
    longTerm.basic_info.long_time_valid = true;
    longTerm.basic_info.use_time_config = { use_time_type: 1, use_start_ts_second: 0, use_end_ts_second: 0, valid_seconds_after_claim: 0 };
    const out = await coupons.run({ 'use-from': '2026-09-01', 'use-to': '2026-09-29' }, harness(couponPlatform({ rows: [relative, longTerm] })).ctx);
    assert.equal(out.result.coupons.length, 2, 'the rows are returned');
    const [e] = out.result.filtersChecked;
    assert.deepEqual([e.filter, e.verdict, e.rows_checked, e.rows_unverifiable], ['use window', 'unverified', 0, 2]);
    assert.deepEqual(e.unverifiable.map((u) => [u.reason, u.rows]), [['relative_use_window', 1], ['long_time_valid', 1]]);
});

test('coupons and coupon: a row that does not name itself is a changed answer (SCHEMA_MISMATCH), not a crash and not a row to skip', async () => {
    for (const bad of [{}, { basic_info: {} }, { basic_info: { template_id: '' } }]) {
        await assert.rejects(() => coupons.run({}, harness(() => ok({ templates: [couponRow(), bad], total_count: 2 })).ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /row 2/.test(e.message), JSON.stringify(bad));
        await assert.rejects(() => coupon.run({ 'template-id': [T1] }, harness(() => ok({ templates: [bad], total_count: 1 })).ctx), (e) => e.code === 'SCHEMA_MISMATCH', JSON.stringify(bad));
    }
});

test('coupons: an invalid filter is refused before anything is sent (the platform would ignore it)', async () => {
    for (const opts of [{ status: '99' }, { status: '0' }, { status: 'x' }, { channel: ['abc'] }, { name: '' }, { 'template-id': ['../x'] }, { 'claim-from': '2026-09-01' }, { 'use-to': '2026-09-01' }, { tool: 'base_coupon', channel: ['57'] }]) {
        const h = harness(couponPlatform());
        await assert.rejects(() => coupons.run(opts, h.ctx), (e) => e.code === 'USAGE', JSON.stringify(opts));
        assert.equal(h.seen.length, 0, `${JSON.stringify(opts)}: nothing may be sent`);
    }
});

test('coupons --tool: the channels come from the catalog; a tool that is not a coupon tool is refused', async () => {
    const h = harness(couponPlatform());
    const out = await coupons.run({ tool: 'base_coupon' }, h.ctx);
    assert.deepEqual(h.seen.map((r) => r.path), ['mkt/tool_list', 'coupon/templates/v2']);
    assert.equal(h.seen[1].query.promotion_channels, '1001');
    assert.deepEqual(out.result.tool, { tool_key: 'base_coupon', tool_name: '基础优惠券', channels: [1001] });
    assert.equal(out.result.total, 0, 'the checked coupon is in channel 57, not 1001');
    for (const [tool, hint] of [['single_price', /promotion-groups --tool single_price/], ['live_flash', /live-flash/], ['installment', /no list command/]]) {
        const g = harness(couponPlatform());
        await assert.rejects(() => coupons.run({ tool }, g.ctx), (e) => e.code === 'USAGE' && hint.test(e.hint), tool);
        assert.equal(g.seen.some((r) => r.path === 'coupon/templates/v2'), false, `${tool}: no coupon list request`);
    }
    await assert.rejects(() => coupons.run({ tool: 'nope' }, harness(couponPlatform()).ctx), (e) => e.code === 'USAGE' && /base_coupon/.test(e.hint));
});

test('coupons: a missing list or total is a changed answer; an inner failure is the platform\'s words', async () => {
    await assert.rejects(() => coupons.run({}, harness(() => ok({ total_count: 0 })).ctx), (e) => e.code === 'SCHEMA_MISMATCH');
    await assert.rejects(() => coupons.run({}, harness(() => ok({ templates: [] })).ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /row total/.test(e.message), 'a missing total is not "complete"');
    await assert.rejects(() => coupons.run({}, harness(() => ok({ templates: [], total_count: null })).ctx), (e) => e.code === 'SCHEMA_MISMATCH');
    await assert.rejects(() => coupons.run({ counts: true }, harness((rec) => (rec.path === 'mkt/query_activity_status_count' ? ok({ success: false, code: 5, msg: '统计失败', data: null }) : couponPlatform()(rec))).ctx),
        (e) => e.code === 'PLATFORM_ERROR' && /统计失败/.test(e.message));
    await assert.rejects(() => coupons.run({ counts: true }, harness((rec) => (rec.path === 'mkt/query_activity_status_count' ? ok({ success: true, data: [] }) : couponPlatform()(rec))).ctx), (e) => e.code === 'SCHEMA_MISMATCH');
});

test('coupons: --counts and --catalog, paging with --all, raw is sensitive', async () => {
    const rows = [couponRow({ id: T1 }), couponRow({ id: T2 }), couponRow({ id: T3 })];
    const h = harness(couponPlatform({ rows }));
    const out = await coupons.run({ counts: true, catalog: true, 'page-size': '2', all: true }, h.ctx);
    assert.deepEqual([out.result.total, out.result.read, out.result.pages, out.result.complete], [3, 3, 2, true]);
    assert.deepEqual(out.result.statusCounts.map((s) => s.status), ['', '2', '3']);
    assert.deepEqual(out.result.channelCatalog, [{ group: 'g', channels: [{ channel: 57, name: 'c57', enabled: true, type: 1 }] }]);
    const raw = await coupons.run({ raw: true }, harness(couponPlatform()).ctx);
    assert.equal(raw.sensitive, true);
    assert.equal(JSON.stringify(raw.result).includes('Some Person'), true, '--raw returns the row whole');
});

// ════════ coupon (detail) ════════

/** The effect-data half of the platform: info only for known ids, but zero-filled cards for ANY id — as the real one does. */
function effectData(known) {
    const cards = (n) => Array.from({ length: n }, (_, i) => ({ metric_key: `M${i}`, metric_name: `m${i}`, unit: '', value: '0', display_value: i === 0 ? '¥0.00' : '0', description: 'd', sub_indicators: [], crowd_indicators: [], order: i }));
    return (rec) => {
        const id = rec.query.activity_id;
        if (rec.path === 'mkt/query_marketing_activity_info') return known.includes(id) && rec.query.activity_biz_type === 'COUPON' ? wrapped({ activity_id: id, activity_name: 'n', activity_biz_type: 'COUPON', activity_biz_type_name: '优惠券', status: 'END', status_name: '已结束', start_time: 's', end_time: 'e', activity_time: 't', tool_type: 'x', create_time: 'c' }) : ok({ success: true, code: 0 });
        if (rec.path === 'mkt/query_marketing_activity_total_data') return wrapped({ data_cards: cards(3) });
        if (rec.path === 'mkt/query_marketing_activity_analysis_data') return wrapped({ date_range: rec.query.date_range, data_cards: cards(3), data_trends: [{ metric_key: 'M0', title: 't', trend_data: { '2026-09-05': [{ series_key: 's', series_name: 'n', value: 0 }] } }] });
        if (rec.path.endsWith('/item_infos')) return ok({ item_infos: [{ item_id: 'ITEM01', item_name: 'n', min_price: 12900, max_price: 12900, total_stock: 33, images: [{ u: 1 }] }] });
        return null;
    };
}
const detailPlatform = (opts = {}) => { const list = couponPlatform(opts); const fx = effectData((opts.rows ?? [couponRow()]).map((r) => r.basic_info.template_id)); return (rec) => fx(rec) ?? list(rec); };

test('coupon: the template by id is the page\'s own list request; the detail leaves out people and account ids; nothing else is read unasked', async () => {
    const h = harness(detailPlatform());
    const out = await coupon.run({ 'template-id': [T1] }, h.ctx);
    assert.equal(h.seen.length, 1);
    assert.deepEqual(h.seen[0].query, { page: '1', page_size: '10', template_ids: T1, promotion_channels: '' });
    assert.equal(h.seen[0].method, 'GET', 'never a POST: POST coupon/templates/v2 creates a coupon');
    assert.deepEqual([out.result.found, out.result.notFound], [1, []]);
    const d = out.result.templates[0].detail;
    assert.equal(d.template_id, T1);
    assert.equal(d.discount.discount_amount_fen, 500);
    for (const secret of ['Some Person', 'Other Person', 'CREATOR-ID', SELLER, 'SND']) assert.equal(JSON.stringify(out.result).includes(secret), false, secret);
    assert.equal(out.result.units.amounts, '分');
});

test('coupon --items --data: list, then item_infos, then the info that gates the two data reads; the range defaults to the last 30 days', async () => {
    const h = harness(detailPlatform());
    const out = await coupon.run({ 'template-id': [T1], items: true, data: true }, h.ctx);
    assert.deepEqual(h.seen.map((r) => r.path), ['coupon/templates/v2', `coupon/templates/${T1}/item_infos`, 'mkt/query_marketing_activity_info', 'mkt/query_marketing_activity_total_data', 'mkt/query_marketing_activity_analysis_data']);
    assert.ok(h.seen.every((r) => r.method === 'GET'));
    const today = todayInShanghai();
    assert.equal(h.seen[4].query.date_range, `${addDays(today, -30)}|${today}`);
    assert.deepEqual(h.seen[2].query, { activity_id: T1, activity_biz_type: 'COUPON' });
    const t = out.result.templates[0];
    assert.deepEqual(t.items, [{ item_id: 'ITEM01', item_name: 'n', min_price: 12900, max_price: 12900, total_stock: 33 }]);
    assert.equal(t.data.available, true);
    assert.equal(t.data.info.activity_id, T1);
    assert.equal(t.data.cumulative.cards[0].money_unit, '元');
    assert.equal(t.data.analysis.date_range, `${addDays(today, -30)}|${today}`);
    assert.equal(t.data.analysis.trends[0].metric_key, 'M0');
    assert.match(out.result.units.effect_data, /元/);
    const ranged = harness(detailPlatform());
    await coupon.run({ 'template-id': [T1], data: true, start: '2026-09-01', end: '2026-09-15' }, ranged.ctx);
    assert.equal(ranged.seen.at(-1).query.date_range, '2026-09-01|2026-09-15');
});

test('coupon: an unknown id is NOT_FOUND — and no effect data is read for it, because the platform would answer with zeros', async () => {
    const h = harness(detailPlatform());
    await assert.rejects(() => coupon.run({ 'template-id': [UNKNOWN], items: true, data: true }, h.ctx), (e) => e.code === 'NOT_FOUND' && /nothing was returned/.test(e.message));
    assert.deepEqual(h.seen.map((r) => r.path), ['coupon/templates/v2'], 'only the list was asked');
    // and the trap itself: a platform that does answer ok, all-zero cards for that id
    const zero = harness(detailPlatform());
    const total = await zero.ctx.transportFactory().request({ method: 'GET', url: `https://ark.xiaohongshu.com/api/edith/mkt/query_marketing_activity_total_data?activity_id=${UNKNOWN}&activity_biz_type=COUPON`, headers: [], body: null }, { app: 'promotionark' });
    assert.equal(JSON.parse(total.text).data.data.data_cards.length, 3, 'the simulation reproduces the real platform: zeros for an id nobody has');
});

test('coupon: a mix of known and unknown ids returns the known and lists the rest', async () => {
    const rows = [couponRow({ id: T1 }), couponRow({ id: T2 })];
    const h = harness(detailPlatform({ rows }));
    const out = await coupon.run({ 'template-id': [T1, UNKNOWN, T2, T1], data: true }, h.ctx);
    assert.deepEqual(out.result.templates.map((x) => x.template_id), [T1, T2], 'duplicates dropped, order kept');
    assert.deepEqual(out.result.notFound, [UNKNOWN]);
    assert.equal(h.seen.filter((r) => r.path === 'mkt/query_marketing_activity_info').length, 2, 'effect data only for the two found');
    assert.equal(h.seen[0].query.template_ids, `${T1},${UNKNOWN},${T2}`);
});

test('coupon: rows for ids that were not asked (the filter ignored), a total that disagrees with the rows, and a list without its total are refused', async () => {
    await assert.rejects(() => coupon.run({ 'template-id': [T1] }, harness(detailPlatform({ rows: [couponRow({ id: T1 }), couponRow({ id: T2 })], ignore: ['template_ids'] })).ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /--template-id/.test(e.message));
    await assert.rejects(() => coupon.run({ 'template-id': [T1] }, harness(() => ok({ templates: [couponRow()], total_count: 5 })).ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /different total/.test(e.message));
    await assert.rejects(() => coupon.run({ 'template-id': [T1] }, harness(() => ok({ templates: [couponRow()] })).ctx), (e) => e.code === 'SCHEMA_MISMATCH');
    await assert.rejects(() => coupon.run({ 'template-id': [T1] }, harness(() => ok({ total_count: 1 })).ctx), (e) => e.code === 'SCHEMA_MISMATCH');
});

test('coupon --data: no activity info means no effect data is read (not zeros); an info for another id, another range, or an inner failure is refused', async () => {
    const noInfo = harness((rec) => (rec.path === 'mkt/query_marketing_activity_info' ? ok({ success: true, code: 0 }) : detailPlatform()(rec)));
    const out = await coupon.run({ 'template-id': [T1], data: true }, noInfo.ctx);
    assert.equal(out.result.templates[0].data.available, false);
    assert.match(out.result.templates[0].data.reason, /all zeros/);
    assert.equal(noInfo.seen.some((r) => /total_data|analysis_data/.test(r.path)), false);
    const other = (rec) => (rec.path === 'mkt/query_marketing_activity_info' ? wrapped({ activity_id: T2, activity_name: 'n' }) : detailPlatform()(rec));
    await assert.rejects(() => coupon.run({ 'template-id': [T1], data: true }, harness(other).ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /different id/.test(e.message));
    const range = (rec) => (rec.path.endsWith('analysis_data') ? wrapped({ date_range: '2020-01-01|2020-01-02', data_cards: [], data_trends: [] }) : detailPlatform()(rec));
    await assert.rejects(() => coupon.run({ 'template-id': [T1], data: true }, harness(range).ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /not the range asked for/.test(e.message));
    const inner = (rec) => (rec.path.endsWith('total_data') ? ok({ success: false, code: 500, msg: '数据服务异常', data: null }) : detailPlatform()(rec));
    await assert.rejects(() => coupon.run({ 'template-id': [T1], data: true }, harness(inner).ctx), (e) => e.code === 'PLATFORM_ERROR' && /数据服务异常/.test(e.message));
    const noCards = (rec) => (rec.path.endsWith('total_data') ? wrapped({}) : detailPlatform()(rec));
    await assert.rejects(() => coupon.run({ 'template-id': [T1], data: true }, harness(noCards).ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /data_cards/.test(e.message));
    const noItems = (rec) => (rec.path.endsWith('/item_infos') ? ok({}) : detailPlatform()(rec));
    await assert.rejects(() => coupon.run({ 'template-id': [T1], items: true }, harness(noItems).ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /item_infos/.test(e.message));
});

test('coupon: usage is checked before anything is sent', async () => {
    const t = (n) => Array.from({ length: n }, (_, i) => `c0ffee00c0ffee00c0ffee${String(i).padStart(2, '0')}`);
    for (const opts of [{}, { 'template-id': ['../x'] }, { 'template-id': t(11) }, { 'template-id': t(6), data: true }, { 'template-id': t(6), items: true }, { 'template-id': [T1], start: '2026-09-01', end: '2026-09-02' }, { 'template-id': [T1], data: true, start: '2026-09-01' }, { 'template-id': [T1], data: true, start: '2026-09-09', end: '2026-09-01' }]) {
        const h = harness(detailPlatform());
        await assert.rejects(() => coupon.run(opts, h.ctx), (e) => e.code === 'USAGE', JSON.stringify(opts).slice(0, 60));
        assert.equal(h.seen.length, 0);
    }
});

// ════════ promotions ════════

test('promotions: an empty answer has a total and no list — empty; the same with a total above 0 is a changed answer', async () => {
    const empty = harness((rec) => (rec.path === 'mkt/activity_search' ? ok({ total: 0 }) : null));
    const out = await promotions.run({}, empty.ctx);
    assert.deepEqual(empty.seen[0].query, { pageIdx: '1', pageSize: '10' });
    assert.deepEqual([out.result.total, out.result.read, out.result.complete, out.result.stop], [0, 0, true, 'empty-page']);
    assert.deepEqual(out.result.filtersChecked, [], 'no filter asked: nothing to report');
    await assert.rejects(() => promotions.run({}, harness(() => ok({ total: 3 })).ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /total is 3/.test(e.message));
    await assert.rejects(() => promotions.run({}, harness(() => ok({})).ctx), (e) => e.code === 'SCHEMA_MISMATCH');
    const rows = await promotions.run({}, harness(() => ok({ total: 1, activities: [{ activity_id: 'A1' }] })).ctx);
    assert.deepEqual(rows.result.promotions, [{ activity_id: 'A1' }]);
});

test('promotions: every filter asked is listed as unverified — an ignored filter looks exactly like an empty answer — with the reasons', async () => {
    const empty = harness((rec) => (rec.path === 'mkt/activity_type_list' ? ok([{ activityTypeName: 'n', activityTypeCode: 'itemSpecialOffer' }]) : ok({ total: 0 })));
    const out = await promotions.run({ status: 'started', type: 'itemSpecialOffer', item: 'i', from: '2026-09-01', to: '2026-09-29' }, empty.ctx);
    assert.deepEqual(out.result.filtersChecked.map((e) => [e.filter, e.verdict, e.rows_checked, e.unverifiable.map((u) => u.reason)]), [
        ['status', 'unverified', 0, ['no_row_check', 'no_rows']], ['type', 'unverified', 0, ['no_row_check', 'no_rows']], ['item', 'unverified', 0, ['no_row_check', 'no_rows']],
        ['activity window', 'unverified', 0, ['no_row_check', 'no_rows']]]);
    assert.deepEqual(out.result.filtersChecked[3].asked, { from: '2026-09-01', to: '2026-09-29' });
    // with rows the empty-answer reason goes, the missing rule stays
    const some = await promotions.run({ status: 'started' }, harness(() => ok({ total: 1, activities: [{ activity_id: 'A1' }] })).ctx);
    assert.deepEqual(some.result.filtersChecked.map((e) => [e.filter, e.verdict, e.rows_unverifiable, e.unverifiable.map((u) => u.reason)]), [['status', 'unverified', 1, ['no_row_check']]]);
});

test('promotions: filters, counts and types; an unknown status or type is refused', async () => {
    const platform = (rec) => (rec.path === 'mkt/activity_type_list' ? ok([{ activityTypeName: '单品特价', activityTypeCode: 'itemSpecialOffer' }])
        : rec.path === 'mkt/query_activity_status_count' ? ok({ success: true, data: [{ activity_biz_type: 'PROMOTION', status_counts: [{ status_desc: '进行中', status_value: 'started', count: 0 }] }] }) : ok({ total: 0 }));
    const h = harness(platform);
    const out = await promotions.run({ status: 'started', type: 'itemSpecialOffer', item: 'i', activity: 'a', from: '2026-09-01', to: '2026-09-29', counts: true }, h.ctx);
    assert.deepEqual(h.seen.map((r) => r.path), ['mkt/activity_type_list', 'mkt/activity_search', 'mkt/query_activity_status_count']);
    assert.deepEqual(Object.keys(h.seen[1].query), ['pageIdx', 'pageSize', 'itemKey', 'activityKey', 'activityType', 'activityStatus', 'activityStartTime', 'activityEndTime']);
    assert.equal(h.seen[1].query.activityStartTime, String(beijingDayStart('2026-09-01')));
    assert.equal(h.seen[2].query.activity_type, 'PROMOTION');
    assert.deepEqual(out.result.statusCounts, [{ status: 'started', desc: '进行中', count: 0 }]);
    for (const opts of [{ status: 'running' }, { from: '2026-09-01' }, { from: '2026-09-09', to: '2026-09-01' }]) {
        const g = harness(platform);
        await assert.rejects(() => promotions.run(opts, g.ctx), (e) => e.code === 'USAGE');
        assert.equal(g.seen.length, 0);
    }
    await assert.rejects(() => promotions.run({ type: 'nope' }, harness(platform).ctx), (e) => e.code === 'USAGE' && /itemSpecialOffer/.test(e.hint));
});

// ════════ promotion-groups / live-flash ════════

test('promotion-groups: each tool asks as its own page does, signed by its own launcher', async () => {
    const platform = () => ok({ groups: [], total: 0 });
    const single = harness(platform);
    await promotionGroups.run({ tool: 'single_price' }, single.ctx);
    assert.equal(decoded(single.seen[0]), 'promotion/groups?page=1&per_page=10&sku_keyword=&target_query_type=1&sort=_id&new_promotion=true&promotion_type=100');
    assert.deepEqual(signed(single.seen[0]), ['x-s', 'x-t', 'authorization'], 'promotionark: no X-S-Common');
    for (const [tool, benefit] of [['full_discount', '"benefitType":"5"'], ['gift', '"benefitType":"7"']]) {
        const h = harness(platform);
        const out = await promotionGroups.run({ tool, keyword: 'k' }, h.ctx);
        assert.match(decoded(h.seen[0]), /^promotion\/groups\?sort=_id&new_promotion=true&page=1&per_page=10&sku_keyword=k&promotion_type=200&cb_types=\[/);
        assert.ok(decoded(h.seen[0]).includes(benefit), tool);
        assert.equal(x3(h.seen[0]), 'ark', `${tool} is signed by the legacy launcher, with its X-S-Common`);
        assert.deepEqual([out.result.app, out.result.total, out.result.complete], ['ark', 0, true]);
        assert.deepEqual(out.result.filtersChecked.map((e) => [e.filter, e.asked, e.verdict, e.unverifiable.map((u) => u.reason)]), [['keyword', 'k', 'unverified', ['no_row_check', 'no_rows']]], 'the keyword was sent and cannot be held to a row');
    }
    const bare = await promotionGroups.run({ tool: 'single_price' }, harness(platform).ctx);
    assert.deepEqual(bare.result.filtersChecked, [], 'no keyword asked: nothing to report');
});

test('promotion-groups and live-flash: a missing list or total is a changed answer; a bad tool or status is refused before sending', async () => {
    await assert.rejects(() => promotionGroups.run({ tool: 'gift' }, harness(() => ok({ total: 0 })).ctx), (e) => e.code === 'SCHEMA_MISMATCH', 'unlike activity_search, groups is present when empty on every page seen');
    await assert.rejects(() => promotionGroups.run({ tool: 'gift' }, harness(() => ok({ groups: [] })).ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /row total/.test(e.message));
    for (const opts of [{}, { tool: 'nope' }]) { const h = harness(() => ok({ groups: [], total: 0 })); await assert.rejects(() => promotionGroups.run(opts, h.ctx), (e) => e.code === 'USAGE'); assert.equal(h.seen.length, 0); }
    const live = harness(() => ok({ groups: [], total: 0 }));
    const out = await liveFlash.run({}, live.ctx);
    assert.equal(decoded(live.seen[0]), 'live-flash/group?status=4&page_no=1&page_size=10&frontend_version=1');
    assert.deepEqual(signed(live.seen[0]), ['x-s', 'x-t', 'authorization']);
    assert.equal(out.result.status, 4);
    assert.deepEqual(out.result.filtersChecked.map((e) => [e.filter, e.asked, e.verdict, e.unverifiable.map((u) => u.reason)]), [['status', 4, 'unverified', ['no_row_check', 'no_rows']]]);
    assert.match(out.result.filtersChecked[0].unverifiable[0].detail, /undocumented/);
    const other = harness(() => ok({ groups: [{ id: 'G1' }], total: 1 }));
    const rows = await liveFlash.run({ status: '2' }, other.ctx);
    assert.equal(other.seen[0].query.status, '2');
    assert.deepEqual(rows.result.groups, [{ id: 'G1' }]);
    await assert.rejects(() => liveFlash.run({}, harness(() => ok({ total: 0 })).ctx), (e) => e.code === 'SCHEMA_MISMATCH');
    await assert.rejects(() => liveFlash.run({ status: 'x' }, harness(() => ok({})).ctx), (e) => e.code === 'USAGE');
});

// ════════ share-gift ════════

test('share-gift: the seller id is read, used as one parameter, and never returned; the page counts from 0', async () => {
    const platform = (rec) => (rec.path === 'seller/info/v2'
        ? ok({ seller_id: SELLER, email: 'owner@example.com', company_name: 'Some Company', name: 'Owner', user_email: 'x@example.com' })
        : ok({ total: 15, activity_list: Array.from({ length: rec.query.page === '0' ? 10 : 5 }, (_, i) => ({ activity_id: `${rec.query.page}-${i}` })) }));
    const h = harness(platform);
    const out = await shareGift.run({ all: true }, h.ctx);
    assert.deepEqual(h.seen.map((r) => decoded(r).replace(SELLER, '<seller>')), ['seller/info/v2', 'review/v2/activity_list?seller_id=<seller>&page=0&page_size=10', 'review/v2/activity_list?seller_id=<seller>&page=1&page_size=10']);
    assert.ok(h.seen.every((r) => x3(r) === 'ark-app-promotion'), 'signed by the share page\'s launcher');
    assert.deepEqual([out.result.total, out.result.read, out.result.complete], [15, 15, true]);
    const text = JSON.stringify(out.result);
    for (const secret of [SELLER, 'owner@example.com', 'Some Company', 'Owner']) assert.equal(text.includes(secret), false, secret);
});

test('share-gift: no seller id, no list, no total — all changed answers', async () => {
    await assert.rejects(() => shareGift.run({}, harness(() => ok({ email: 'x' })).ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /seller_id/.test(e.message));
    await assert.rejects(() => shareGift.run({}, harness(() => ok({ seller_id: '' })).ctx), (e) => e.code === 'SCHEMA_MISMATCH');
    const seller = (rec) => (rec.path === 'seller/info/v2' ? ok({ seller_id: SELLER }) : null);
    await assert.rejects(() => shareGift.run({}, harness((rec) => seller(rec) ?? ok({ total: 0 })).ctx), (e) => e.code === 'SCHEMA_MISMATCH');
    await assert.rejects(() => shareGift.run({}, harness((rec) => seller(rec) ?? ok({ activity_list: [] })).ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /row total/.test(e.message));
    const empty = await shareGift.run({}, harness((rec) => seller(rec) ?? ok({ total: 0, activity_list: [] })).ctx);
    assert.deepEqual([empty.result.total, empty.result.complete], [0, true]);
});

// ════════ activity-signup ════════

const item = (n, over = {}) => ({ item_id: `ITEM0${n}`, item_name: `name ${n}`, item_short_title: 's', price: '129~129', stock: 5, item_status: 1, sign_up: false, can_cover: false, image: 'u', item_target_info: '{}', extra_info_map: { is_wish_list_item: false }, first_category_name: 'a', second_category_name: 'b', channel: 0, ...over });
const sku = (n, itemId, over = {}) => ({ sku_id: `SKU${n}`, item_id: itemId, name: 'n', price: 129, original_price: 0, price_type: 1, tax_type: 1, price_tax: { post_tax: 129 }, stock: 2, available: true, buyable: true, sign_up: false, can_cover: false, is_channel: false, images: [1], ...over });

/** The enrolment half of the platform. `known` sub-activities exist; anything else gets the default object the real one answers. */
function signupPlatform({ known = [SUB], items = [item(1), item(2), item(3)], registered = [], skus = {}, omit = {} } = {}) {
    return (rec) => {
        const m = rec.path.match(/^campaign\/sub_activity\/([^/]+)(\/pool-item)?$/);
        if (m && !m[2]) return known.includes(m[1]) ? ok({ id: m[1], activity_id: ACT, name: 'sub' }) : ok({ recruit_obj: 0 });
        if (m && m[2]) {
            if (!known.includes(m[1])) return { code: -90147, success: false, msg: '子活动不存在', data: null };
            const scene = rec.body.scene_type;
            const list = scene === 1 ? items : [];
            const page = list.slice((rec.body.page - 1) * rec.body.per_page, rec.body.page * rec.body.per_page);
            return ok(list.length === 0 && !omit.keepList ? { total: 0 } : { total: omit.total ?? list.length, ...(omit.items ? {} : { items: page }) });
        }
        if (rec.path === 'campaign/search-signup-target') {
            // the real platform answers {total: 0} for an unknown sub-activity too — the reason the sub-activity is read first
            const list = known.includes(rec.body.sub_activity_id) ? registered : [];
            return ok(list.length === 0 ? { total: 0 } : { total: omit.total ?? list.length, ...(omit.targets ? {} : { targets: list.slice((rec.body.page - 1) * rec.body.per_page, rec.body.page * rec.body.per_page) }) });
        }
        if (rec.path === 'campaign/product_sku') { const list = skus[rec.query.item_id] ?? [sku(1, rec.query.item_id)]; return ok({ total: omit.skuTotal ?? list.length, skus: omit.skus ? undefined : list }); }
        throw new Error(`unexpected request ${rec.method} ${rec.path}`);
    };
}

test('activity-signup: the sub-activity is read first, then the pool of registrable items; rows are whitelisted and the unit is 元', async () => {
    const h = harness(signupPlatform());
    const out = await activitySignup.run({ 'sub-activity-id': SUB }, h.ctx);
    assert.deepEqual(h.seen.map((r) => `${r.method} ${r.path}`), [`GET campaign/sub_activity/${SUB}`, `POST campaign/sub_activity/${SUB}/pool-item`]);
    assert.deepEqual(h.seen[1].body, { page: 1, per_page: 20, scene_type: 1, item_status: 1, sort: 'goods_total_30d', direction: 'desc' });
    assert.ok(h.seen.every((r) => x3(r) === 'activityark'));
    assert.deepEqual(out.result.subActivity, { id: SUB, activity_id: ACT, name: 'sub' });
    assert.deepEqual([out.result.view, out.result.scene, out.result.total, out.result.read, out.result.complete], ['registrable', 1, 3, 3, true]);
    assert.equal(out.result.items[0].price, '129~129');
    assert.equal(JSON.stringify(out.result.items).includes('"image"'), false);
    assert.equal(out.result.units.amounts, '元');
    const raw = await activitySignup.run({ 'sub-activity-id': SUB, raw: true }, harness(signupPlatform()).ctx);
    assert.equal(raw.result.items[0].image, 'u');
});

test('activity-signup: an unknown sub-activity is NOT_FOUND before any list is asked — the enrolled list would answer {total: 0} for it', async () => {
    for (const view of ['registrable', 'unregistrable', 'registered']) {
        const h = harness(signupPlatform());
        await assert.rejects(() => activitySignup.run({ 'sub-activity-id': UNKNOWN, view }, h.ctx), (e) => e.code === 'NOT_FOUND', view);
        assert.deepEqual(h.seen.map((r) => r.path), [`campaign/sub_activity/${UNKNOWN}`], `${view}: only the sub-activity was read`);
    }
    await assert.rejects(() => activitySignup.run({ 'sub-activity-id': SUB }, harness((rec) => (rec.path === `campaign/sub_activity/${SUB}` ? ok({ id: 'ffffffffffffffffffffffff' }) : signupPlatform()(rec))).ctx), (e) => e.code === 'SCHEMA_MISMATCH');
});

test('activity-signup: lists left out at total 0 are empty; left out beside a total above 0 they are a changed answer', async () => {
    const empty = await activitySignup.run({ 'sub-activity-id': SUB, view: 'unregistrable' }, harness(signupPlatform()).ctx);
    assert.deepEqual([empty.result.total, empty.result.read, empty.result.complete, empty.result.items], [0, 0, true, []]);
    const none = await activitySignup.run({ 'sub-activity-id': SUB, view: 'registered' }, harness(signupPlatform()).ctx);
    assert.deepEqual([none.result.total, none.result.complete, none.result.targets], [0, true, []]);
    await assert.rejects(() => activitySignup.run({ 'sub-activity-id': SUB }, harness(signupPlatform({ omit: { items: true } })).ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /total is 3/.test(e.message));
    await assert.rejects(() => activitySignup.run({ 'sub-activity-id': SUB, view: 'registered' }, harness(signupPlatform({ registered: [{ targetId: 'T1' }], omit: { targets: true } })).ctx), (e) => e.code === 'SCHEMA_MISMATCH');
    await assert.rejects(() => activitySignup.run({ 'sub-activity-id': SUB }, harness((rec) => (rec.path.endsWith('/pool-item') ? ok({ items: [] }) : signupPlatform()(rec))).ctx), (e) => e.code === 'SCHEMA_MISMATCH', 'no total');
    await assert.rejects(() => activitySignup.run({ 'sub-activity-id': SUB }, harness((rec) => (rec.path.endsWith('/pool-item') ? { code: 0, success: true, data: { success: false, code: 7, msg: '池服务异常', data: null } } : signupPlatform()(rec))).ctx), (e) => e.code === 'SCHEMA_MISMATCH' || e.code === 'PLATFORM_ERROR');
});

test('activity-signup registered: the rows come back as sent, with the page\'s request body', async () => {
    const h = harness(signupPlatform({ registered: [{ targetId: 'T1', skuTargetInfo: '{"skuName":"n"}' }, { targetId: 'T2' }] }));
    const out = await activitySignup.run({ 'sub-activity-id': SUB, view: 'registered' }, h.ctx);
    assert.deepEqual(h.seen[1].body, { sub_activity_id: SUB, page: 1, per_page: 20, target_status_list: [], keyword: '', keyword_type: 'sku' });
    assert.deepEqual(out.result.targets.map((x) => x.targetId), ['T1', 'T2']);
    assert.equal(out.result.scene, null);
});

test('activity-signup --skus: one request per item, each checked against the item it was asked for', async () => {
    const h = harness(signupPlatform({ skus: { ITEM02: [sku(1, 'ITEM02'), sku(2, 'ITEM02')] } }));
    const out = await activitySignup.run({ 'sub-activity-id': SUB, skus: true }, h.ctx);
    assert.deepEqual(h.seen.filter((r) => r.path === 'campaign/product_sku').map((r) => r.query.item_id), ['ITEM01', 'ITEM02', 'ITEM03']);
    assert.equal(out.result.items[1].skus.length, 2);
    assert.equal(out.result.items[1].skus[0].price, 129);
    assert.equal(JSON.stringify(out.result.items).includes('images'), false);
    await assert.rejects(() => activitySignup.run({ 'sub-activity-id': SUB, skus: true }, harness(signupPlatform({ omit: { skuTotal: 9 } })).ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /different total/.test(e.message));
    await assert.rejects(() => activitySignup.run({ 'sub-activity-id': SUB, skus: true }, harness(signupPlatform({ omit: { skus: true } })).ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /no skus list/.test(e.message));
    await assert.rejects(() => activitySignup.run({ 'sub-activity-id': SUB, skus: true }, harness(signupPlatform({ skus: { ITEM01: [sku(1, 'OTHER1')] } })).ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /another item/.test(e.message));
});

test('activity-signup: usage is checked before anything is sent', async () => {
    for (const opts of [{}, { 'sub-activity-id': '../x' }, { 'sub-activity-id': SUB, view: 'all' }, { 'sub-activity-id': SUB, view: 'registered', skus: true }, { 'sub-activity-id': SUB, skus: true, 'page-size': '50', pages: '2' }]) {
        const h = harness(signupPlatform());
        await assert.rejects(() => activitySignup.run(opts, h.ctx), (e) => e.code === 'USAGE', JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
});

// ════════ nothing here can write ════════

test('every request these commands send is a GET, or a POST registered as a read (the guard would refuse the rest)', async () => {
    const all = [];
    const record = (h) => all.push(...h.seen);
    const runs = [
        [promotionTools, { types: true, portal: true }, (rec) => (rec.path === 'mkt/tool_list' ? wrapped(TOOL_LIST) : rec.path === 'mkt/activity_type_list' ? ok([]) : ok({ mktToolInfos: [] }))],
        [coupons, { counts: true, catalog: true }, couponPlatform()],
        [coupon, { 'template-id': [T1], items: true, data: true }, detailPlatform()],
        [promotions, { counts: true, types: true }, (rec) => (rec.path === 'mkt/query_activity_status_count' ? ok({ success: true, data: [{ status_counts: [] }] }) : rec.path === 'mkt/activity_type_list' ? ok([]) : ok({ total: 0 }))],
        [promotionGroups, { tool: 'gift' }, () => ok({ groups: [], total: 0 })],
        [liveFlash, {}, () => ok({ groups: [], total: 0 })],
        [shareGift, {}, (rec) => (rec.path === 'seller/info/v2' ? ok({ seller_id: SELLER }) : ok({ total: 0, activity_list: [] }))],
        [activitySignup, { 'sub-activity-id': SUB, skus: true }, signupPlatform()],
        [activitySignup, { 'sub-activity-id': SUB, view: 'registered' }, signupPlatform()],
    ];
    for (const [cmd, opts, platform] of runs) { const h = harness(platform); await cmd.run(opts, h.ctx); record(h); }
    assert.ok(all.length > 20);
    const posts = new Set(all.filter((r) => r.method !== 'GET').map((r) => `${r.method} ${r.path.replace(SUB, '{sub}')}`));
    assert.deepEqual([...posts].sort(), ['POST campaign/search-signup-target', 'POST campaign/sub_activity/{sub}/pool-item']);
    assert.equal(all.some((r) => r.path === 'coupon/templates/v2' && r.method !== 'GET'), false, 'POST coupon/templates/v2 is the create call');
});
