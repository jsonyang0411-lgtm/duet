import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as strategyCreate from '../src/commands/buyin/promotion-strategy-create.mjs';
import * as authorFilters from '../src/commands/buyin/author-filters.mjs';
import {
    canonicalCondition, circleDefaults, circleFromConditions, circleInfoOf, conditionDifferences, conditionKey, fieldIndex, filterModels, isNarrowing,
} from '../src/commands/buyin/promotion-circle-conditions.mjs';
import { LONG_TERM, orientCreateBody, parseCommission, publicBounds, publicEndOf, publicLayeredBody, publicModeOf, wholeNumber } from '../src/commands/buyin/promotion-layered-common.mjs';
import { strategyCreateRequest } from '../src/commands/buyin/promotion-write-common.mjs';
import { item, noStrategyRow, row, strat } from './buyin-write-harness.mjs';
import { dataRow, filterAnswer, layeredNavigation, makeOrientPlatform, pid, rawAnswer, runAt, strategyRow } from './buyin-promo-orient-harness.mjs';

// `buyin promotion-strategy-create` — the layered public mode (公开分层佣金): a double default and 圈选达人 circles, and the guarantee that every other input is sent as it always was. The body is
// the page's layered builder `v` (grade B, never captured); the fake platform answers only the shapes the page's code shows (no answer of getPromotionData, allKolCosLimit, the strategy
// circle's filter or the strategy drawer has ever been seen). The clock is fixed (ctx.now: 2026-10-20 10:00:00 Beijing time). Every run asserts that its transports were all closed.

const go = (argv, platform, opts) => runAt('promotion-strategy-create', strategyCreate, argv, platform, opts);
const closed = (r, made = 1) => { assert.equal(r.made, made, 'transports made'); assert.equal(r.closed, made, 'transports closed'); return r; };
const usage = (r) => { assert.equal(r.code, 2, r.err); assert.equal(r.made, 0, 'a usage error makes no transport'); assert.deepEqual(r.platform.log, [], 'and sends nothing'); return r; };
const tmpFile = (obj, name = 'agreement.json') => { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-by-layered-')), name); fs.writeFileSync(f, typeof obj === 'string' ? obj : JSON.stringify(obj)); return f; };
const ids = (...ns) => ns.map(pid).join(',');
const creates = (platform) => platform.writes.filter((w) => w.path === '/pc/api/strategy/create');
const models = () => filterModels(filterAnswer().headers);
const info = (list) => list.map((c) => c.condition_circle_info);
const fixedInfo = (c) => ({ cos_ratio: c, ladder_cos_ratio: 0, cos_ratio_type: 1, ad_requirement: [] });
const doubleInfo = (c, s, ad = []) => ({ cos_ratio: c, ladder_cos_ratio: s, cos_ratio_type: 3, ad_requirement: ad });
const editable = (...ns) => ns.map((n) => noStrategyRow(n));
const readonly = (...ns) => ns.map((n) => row(n));
const LEVELS = { author_level_new: ['1', '2'], sales_30d_bottom: '5000' };
const CIRCLE_A = { conditions: LEVELS, to: '20/30' };
const CIRCLE_B = { conditions: { fans_gender: '2' }, to: 25 };
const INFO_A = { kol_level: [1, 2], gmv_bottom: 5000, category: [10, 20, 30], gmv_top: 50000 };
const INFO_B = { fans_gender: '2', kol_level: [1, 2, 3], category: [10, 20, 30], gmv_bottom: 0, gmv_top: 50000 };
const agreement = (over) => tmpFile({ targets: [{ id: pid(1) }, { id: pid(2) }], ...over });

// ---------------------------------------------------------------------------------------------------------------------
// What the command has always done is still done, byte for byte, with no read it did not make

test('unchanged: a fixed commission for the all-creator strategy sends the body it always sent and makes none of the layered reads', async () => {
    const p = makeOrientPlatform({ rows: editable(1, 2) });
    const r = closed(await go(['--id', ids(1, 2), '--to', '30', '--execute'], p));
    assert.equal(r.code, 0, r.err);
    assert.equal(JSON.stringify(creates(p)[0].body), JSON.stringify(JSON.parse(strategyCreateRequest([{ productId: pid(1), cosRatio: 30 }, { productId: pid(2), cosRatio: 30 }]).body)));
    assert.deepEqual(p.log, [
        'GET /pc/api/promotion/getDeliveredProductList', 'GET /pc/api/promotion/getDeliveredProductList', 'POST /pc/api/strategy/create', 'GET /pc/api/promotion/getDeliveredProductList',
    ], 'the first read, the read just before the send, the one send, the read-back — and nothing else');
    assert.equal(p.orient.dataReads.length + p.orient.limitReads.length + p.orient.filterReads.length + p.orient.checks.length, 0);
    assert.equal(p.strategyReads.length, 0, 'no drawer read');
    assert.deepEqual(r.json().items.map((i) => i.outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
});

test('unchanged: per-product fixed commissions (an agreement of the old shape) and every old refusal read as before', async () => {
    const p = makeOrientPlatform({ rows: editable(1, 2, 3) });
    const file = tmpFile({ targets: [{ id: pid(1), to: 30 }, { id: pid(2), to: 12 }, { id: pid(3), to: '7' }] });
    const r = closed(await go(['--agreement', file, '--execute'], p));
    assert.equal(r.code, 0, r.err);
    assert.equal(JSON.stringify(creates(p)[0].body), JSON.stringify(JSON.parse(strategyCreateRequest([{ productId: pid(1), cosRatio: 30 }, { productId: pid(2), cosRatio: 12 }, { productId: pid(3), cosRatio: 7 }]).body)));
    assert.equal(p.orient.dataReads.length, 0);
    // old-shaped misuse is refused in the old words, not the new parser's
    const unknown = usage(await go(['--agreement', tmpFile({ foo: 1, targets: [{ id: pid(1), to: 30 }] })], makeOrientPlatform()));
    assert.match(unknown.err, /the agreement has unknown top-level key\(s\): foo/);
    assert.doesNotMatch(unknown.err, /allowed:/);
    const from = usage(await go(['--agreement', tmpFile({ targets: [{ id: pid(1), to: 30, from: 20 }] })], makeOrientPlatform()));
    assert.match(from.err, /a create has no current value to approve: leave "from" out/);
    const both = usage(await go(['--agreement', tmpFile({ targets: [{ id: pid(1), to: 30 }] }), '--to', '30'], makeOrientPlatform()));
    assert.match(both.err, /give --agreement, or --id \(with --to \/ --from\), not both/);
    assert.match(usage(await go(['--id', pid(1), '--to', '51'], makeOrientPlatform())).err, /whole number from 1 to 50 \(this tool's bound for a create/);
    assert.match(usage(await go(['--agreement', path.join(os.tmpdir(), 'dy-no-such-file.json')], makeOrientPlatform())).err, /cannot read --agreement/);
    assert.match(usage(await go(['--id', pid(1)], makeOrientPlatform())).err, /--to is required/);
    usage(await go(['--agreement', tmpFile('{"targets":[{"id":"1","to":30,"to":31}]}')], makeOrientPlatform()));
});

test('unchanged: the layered builder with a fixed default and no circle is the old body, byte for byte (a pure comparison of the two builders)', () => {
    const productIds = [pid(1), pid(2), pid(3)];
    const layered = publicLayeredBody({ productIds, mode: 'editable', def: { type: 1, ratio: 30, second: null }, circles: [], ad: [] });
    const old = JSON.parse(strategyCreateRequest(productIds.map((productId) => ({ productId, cosRatio: 30 }))).body);
    assert.equal(JSON.stringify(layered), JSON.stringify(old));
});

// ---------------------------------------------------------------------------------------------------------------------
// The double default

test('double default: --to N/M for the default (其余达人) strategy — the body of the page\'s layered builder, one value for every product, no end_time, ad_requirement from --ad-requirement', async () => {
    const p = makeOrientPlatform({ rows: editable(1, 2), defaultInDrawer: true });
    const r = closed(await go(['--id', ids(1, 2), '--to', '20/30', '--ad-requirement', '真人出镜,3', '--execute'], p));
    assert.equal(r.code, 0, r.err);
    const expected = {
        is_check_swap: true, product_ids: ids(1, 2),
        all_kol_strategy: { is_create: true, cos_ratio: [20, 20], cos_ratio_info: [doubleInfo(20, 30, [1, 3]), doubleInfo(20, 30, [1, 3])] },
        orient_kol_strategy: [], condition_circle_strategy: [],
    };
    assert.equal(JSON.stringify(creates(p)[0].body), JSON.stringify(expected));
    assert.deepEqual(Object.keys(creates(p)[0].body), ['is_check_swap', 'product_ids', 'all_kol_strategy', 'orient_kol_strategy', 'condition_circle_strategy']);
    assert.deepEqual(r.json().items.map((i) => i.outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
    assert.equal(p.orient.filterReads.length, 0, 'no circle: the filter is not read');
    assert.equal(p.orient.dataReads.length, 1);
    assert.equal(p.orient.limitReads.length, 1);
    assert.match(item(r, pid(1)).detail, /Expected change also observed: status: 3 -> 2; strategyId: null -> \d+; cosRatio: -1 -> 20/);
    // no ad requirement: []
    const q = makeOrientPlatform({ rows: editable(1) });
    await go(['--id', pid(1), '--to', '20/30', '--execute'], q);
    assert.deepEqual(creates(q)[0].body.all_kol_strategy.cos_ratio_info, [doubleInfo(20, 30, [])]);
});

test('double default: only where the shop is offered it and only on the layered page; one value for every product; --ad-requirement only for a double commission', async () => {
    const none = makeOrientPlatform({ rows: editable(1), navigation: layeredNavigation({ is_ad_double_cos: false }) });
    const a = closed(await go(['--id', pid(1), '--to', '20/30', '--execute'], none));
    assert.match(item(a, pid(1)).detail, /not offered the double commission \(is_ad_double_cos is false\)/);
    assert.equal(creates(none).length, 0);
    const legacy = makeOrientPlatform({ rows: editable(1), navigation: layeredNavigation({ is_multi_level: false }) });
    const b = closed(await go(['--id', pid(1), '--to', '20/30', '--execute'], legacy));
    assert.match(item(b, pid(1)).detail, /legacy one \(is_multi_level is false\)/);
    assert.equal(creates(legacy).length, 0);
    const per = tmpFile({ targets: [{ id: pid(1), to: '20/30' }, { id: pid(2), to: '15/25' }] });
    assert.match(usage(await go(['--agreement', per], makeOrientPlatform())).err, /different default commissions: the layered builder .* has one value for every product/);
    const mixed = tmpFile({ targets: [{ id: pid(1), to: '20/30' }, { id: pid(2), to: 20 }] });
    usage(await go(['--agreement', mixed], makeOrientPlatform()));
    const some = tmpFile({ targets: [{ id: pid(1), to: '20/30' }, { id: pid(2) }] });
    assert.match(usage(await go(['--agreement', some], makeOrientPlatform())).err, /have no "to" while others do/);
    usage(await go(['--id', pid(1), '--to', '25', '--ad-requirement', '1'], makeOrientPlatform()));
    for (const to of ['20/', '/30', '20/30/40', '20/x', '101/30', '20/101', ' 20 / 30 x']) usage(await go(['--id', pid(1), '--to', to], makeOrientPlatform()));
    usage(await go(['--id', pid(1), '--to', '20/30', '--ad-requirement', '4'], makeOrientPlatform()));
    const ok = closed(await go(['--id', pid(1), '--to', ' 20 / 30 '], makeOrientPlatform({ rows: editable(1) })));
    assert.equal(ok.code, 0, ok.err);
});

test('double default: the read-back needs both values of the row — a second value that did not apply is not a success', async () => {
    const stuck = makeOrientPlatform({ rows: editable(1), afterCreate: (st) => { st.rows[0].cos_info.cos_ratio_ad = 99; } });
    const a = closed(await go(['--id', pid(1), '--to', '20/30', '--execute'], stuck));
    assert.equal(item(a, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(a, pid(1)).detail, /the row's second value is 99, not 30/);
    const silent = makeOrientPlatform({ rows: editable(1), afterCreate: (st) => { delete st.rows[0].cos_info.cos_ratio_ad; } });
    const b = closed(await go(['--id', pid(1), '--to', '20/30', '--execute'], silent));
    assert.equal(item(b, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(b, pid(1)).detail, /not everything could be compared: the row does not carry the double commission's second value \(cos_info\.cos_ratio_ad\)/);
    const type = makeOrientPlatform({ rows: editable(1), afterCreate: (st) => { st.rows[0].cos_info.all_cos_ratio_type = 1; } });
    const c = closed(await go(['--id', pid(1), '--to', '20/30', '--execute'], type));
    assert.match(item(c, pid(1)).detail, /the row's commission type is 1, not double \(3\)/);
});

// ---------------------------------------------------------------------------------------------------------------------
// The circles

test('circles: the body — each circle { condition_circle_info, cos_ratio [numbers], cos_ratio_info [c(…)], end_time }, one value for every product, the default without end_time, the same ad_requirement for every double strategy', async () => {
    const p = makeOrientPlatform({ rows: editable(1, 2) });
    const file = agreement({ circles: [CIRCLE_A, CIRCLE_B], adRequirement: [1, 3], targets: [{ id: pid(1), to: 10 }, { id: pid(2), to: 10 }] });
    const r = closed(await go(['--agreement', file, '--execute'], p));
    assert.equal(r.code, 0, r.err);
    const expected = {
        is_check_swap: true, product_ids: ids(1, 2),
        all_kol_strategy: { is_create: true, cos_ratio: [10, 10], cos_ratio_info: [fixedInfo(10), fixedInfo(10)] },
        orient_kol_strategy: [],
        condition_circle_strategy: [
            { condition_circle_info: INFO_A, cos_ratio: [20, 20], cos_ratio_info: [doubleInfo(20, 30, [1, 3]), doubleInfo(20, 30, [1, 3])], end_time: '3000-01-01 00:00:00' },
            { condition_circle_info: INFO_B, cos_ratio: [25, 25], cos_ratio_info: [fixedInfo(25), fixedInfo(25)], end_time: '3000-01-01 00:00:00' },
        ],
    };
    assert.equal(JSON.stringify(creates(p)[0].body), JSON.stringify(expected));
    assert.deepEqual(Object.keys(creates(p)[0].body.condition_circle_strategy[0]), ['condition_circle_info', 'cos_ratio', 'cos_ratio_info', 'end_time']);
    assert.deepEqual(Object.keys(creates(p)[0].body.condition_circle_strategy[0].condition_circle_info), ['kol_level', 'gmv_bottom', 'category', 'gmv_top'], 'the values in the order given, then the defaults the form left unset');
    assert.equal(p.orient.filterReads.length, 1);
    assert.equal(JSON.stringify(p.orient.filterReads[0]), JSON.stringify({ type: '1', req_scene: '10007' }), 'the strategy circle\'s filter: type 1, req_scene 10007, in that order');
    assert.match(r.json().evidence, /grade B.*no answer of getPromotionData, allKolCosLimit \(with product ids\), the strategy circle's filter or the strategy drawer's list has ever been captured/);
    assert.deepEqual(r.json().items.map((i) => i.outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
    assert.equal(r.json().createdStrategies.length, 4, 'two circle strategies per product');
});

test('circles: the public mode has no end time — every circle carries 3000-01-01 00:00:00, --end takes "long" only and a date-time is refused with the page\'s own sentence', async () => {
    const make = (end) => agreement({ circles: [CIRCLE_B], ...(end === undefined ? {} : { end }), targets: [{ id: pid(1), to: 10 }] });
    const LONG = '3000-01-01 00:00:00';
    for (const [label, argv] of [
        ['nothing', ['--agreement', make()]],
        ['the agreement says long', ['--agreement', make('long')]],
        ['the agreement says the constant', ['--agreement', make(LONG)]],
        ['--end long', ['--agreement', make(), '--end', 'long']],
        ['--end with the constant', ['--agreement', make(), '--end', LONG]],
    ]) {
        const p = makeOrientPlatform({ rows: editable(1) });
        const r = closed(await go([...argv, '--execute'], p));
        assert.equal(r.code, 0, `${label}: ${r.err}`);
        assert.equal(creates(p)[0].body.condition_circle_strategy[0].end_time, LONG, label);
        assert.deepEqual(r.json().layered.end, { text: LONG, longTerm: true }, label);
    }
    // a date-time — a future one, a past one, the three-minute edge, a malformed one — is not the page's to give: the sentence of the disabled 设置结束时间 button
    for (const end of ['2026-12-31 23:59:59', '2026-10-20 10:03:00', '2026-10-19 12:00:00', 'someday', '2026-02-30 10:00:00', '']) {
        const a = usage(await go(['--agreement', make(end)], makeOrientPlatform()));
        assert.match(a.err, /agreement "end": 佣金策略为公开分层佣金时不允许设置结束时间 \(the page's 设置结束时间 button is disabled in the 公开分层佣金 mode and the circles always carry the long-term end 3000-01-01 00:00:00\); leave agreement "end" out or give "long"/, end);
        const b = usage(await go(['--agreement', make(), '--end', end], makeOrientPlatform()));
        assert.match(b.err, /--end: 佣金策略为公开分层佣金时不允许设置结束时间/, end);
    }
    usage(await go(['--agreement', make(5)], makeOrientPlatform()));
    usage(await go(['--agreement', make('long'), '--end', 'long'], makeOrientPlatform()));
    // without a circle there is no end either: the default strategy carries none, and a dated --end is the same refusal; "long" changes nothing
    const none = usage(await go(['--id', pid(1), '--to', '20/30', '--end', '2026-12-31 23:59:59'], makeOrientPlatform()));
    assert.match(none.err, /佣金策略为公开分层佣金时不允许设置结束时间/);
    const plain = makeOrientPlatform({ rows: editable(1) });
    const ok = closed(await go(['--id', pid(1), '--to', '20/30', '--end', 'long', '--execute'], plain));
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual(creates(plain)[0].body.condition_circle_strategy, [], 'no circle: no end_time anywhere');
});

test('circles: at most four in one create — the page\'s add button stops there (最多支持 4 个人群策略)', async () => {
    const circle = (conditions) => ({ conditions, to: 25 });
    const five = [circle({ fans_gender: '1' }), circle({ fans_gender: '2' }), circle({ author_level_new: ['1'] }), circle({ author_level_new: ['2'] }), circle({ author_level_new: ['3'] })];
    const tooMany = usage(await go(['--agreement', agreement({ circles: five, targets: [{ id: pid(1), to: 10 }] })], makeOrientPlatform()));
    assert.match(tooMany.err, /lists 5 circles; the page takes at most 4 in one create \(its add button stops there: 最多支持 4 个人群策略\)/);
    const p = makeOrientPlatform({ rows: editable(1) });
    const r = closed(await go(['--agreement', agreement({ circles: five.slice(0, 4), targets: [{ id: pid(1), to: 10 }] }), '--execute'], p));
    assert.equal(r.code, 0, r.err);
    assert.equal(creates(p)[0].body.condition_circle_strategy.length, 4);
    assert.deepEqual(r.json().items.map((i) => i.outcome), ['VERIFIED_SUCCESS']);
    // the default is not a circle: it does not count against the four
    assert.equal(creates(p)[0].body.all_kol_strategy.is_create, true);
});

test('circles: the conditions are checked against the filter BEFORE anything is sent — an unknown field or value, "-1", a single choice given several, a disabled option, a cascade field, a bad band, a circle that narrows nothing', async () => {
    const bad = (conditions) => async () => {
        const p = makeOrientPlatform({ rows: editable(1) });
        const r = closed(await go(['--agreement', agreement({ circles: [{ conditions, to: 25 }], targets: [{ id: pid(1), to: 10 }] }), '--execute'], p));
        assert.equal(r.code, 2, r.err);
        assert.equal(creates(p).length, 0, 'nothing is sent');
        return r;
    };
    assert.match((await bad({ no_such_field: '1' })()).err, /circle 1: unknown condition field "no_such_field" \(the filter's field names: author_level_new, main_cate_new, sales_30d_bottom, sales_30d_top, fans_gender, fans_age, fans_city_code\)/);
    assert.match((await bad({ author_level_new: ['1', '9'] })()).err, /condition field "author_level_new": value "9" not among its options \(1, 2, 3; "-1" \/ 不限 is no condition: leave the field out\)/);
    assert.match((await bad({ author_level_new: ['-1'] })()).err, /not among its options/);
    assert.match((await bad({ fans_gender: ['1', '2'] })()).err, /"fans_gender" is a single choice: one value, not 2/);
    assert.match((await bad({ fans_age: ['3'] })()).err, /option "3" is disabled \(invalid\) in the filter/);
    assert.match((await bad({ fans_city_code: ['110000'] })()).err, /"fans_city_code" is a cascade field: the value the page's form holds for it has never been seen/);
    assert.match((await bad({ sales_30d_bottom: '10000', sales_30d_top: '5000' })()).err, /the sales band is not a band: sales_30d_bottom must be below sales_30d_top/);
    assert.match((await bad({ sales_30d_bottom: '7' })()).err, /"sales_30d_bottom": value "7" not among its options \(0, 5000, 10000; /);
    assert.match((await bad({ sales_30d_bottom: ['0', '5000'] })()).err, /takes one value/);
    assert.match((await bad({ author_level_new: [] })()).err, /has an empty list/);
    assert.match((await bad({ author_level_new: [true] })()).err, /must be text or numbers/);
    assert.match((await bad({ author_level_new: ['1', '1'] })()).err, /names the same value twice/);
    assert.match((await bad({})()).err, /no condition narrows the creators.*请选择达人圈选条件/);
    assert.match((await bad({ author_level_new: ['1', '2', '3'] })()).err, /no condition narrows the creators/, 'every level is the default: it narrows nothing');
    assert.match((await bad({ sales_30d_bottom: '0', sales_30d_top: '50000' })()).err, /no condition narrows the creators/, 'the whole sales band is the default');
    assert.match((await bad({ main_cate_new: [10, 20, 30] })()).err, /no condition narrows the creators/);
    // every problem of a circle is listed at once
    const many = await bad({ x: '1', fans_gender: ['1', '2'], author_level_new: ['9'] })();
    assert.match(many.err, /unknown condition field "x".*single choice.*not among its options/);
    // the second circle is named
    const second = makeOrientPlatform({ rows: editable(1) });
    const r = closed(await go(['--agreement', agreement({ circles: [CIRCLE_B, { conditions: { fans_gender: '7' }, to: 25 }], targets: [{ id: pid(1), to: 10 }] })], second));
    assert.match(r.err, /circle 2: condition field "fans_gender"/);
    // a value may be a number and an option a single text
    const ok = makeOrientPlatform({ rows: editable(1) });
    const g = closed(await go(['--agreement', agreement({ circles: [{ conditions: { main_cate_new: [20], author_level_new: [1], fans_age: [1, '2'] }, to: 25 }], targets: [{ id: pid(1), to: 10 }] }), '--execute'], ok));
    assert.equal(g.code, 0, g.err);
    assert.equal(JSON.stringify(creates(ok)[0].body.condition_circle_strategy[0].condition_circle_info), JSON.stringify({ category: [20], kol_level: [1], fans_age: ['1', '2'], gmv_bottom: 0, gmv_top: 50000 }));
});

test('circles: the shape of a circle — an object with conditions, to and a note only; its "to" a fixed or double commission (never a ladder); a list that is not empty', async () => {
    const with_ = (circles) => agreement({ circles, targets: [{ id: pid(1), to: 10 }] });
    for (const circles of [
        [], 'x', {}, [null], ['x'], [{ to: 25 }], [{ conditions: LEVELS }], [{ conditions: LEVELS, to: 25, color: 'x' }], [{ conditions: LEVELS, to: 25, note: 5 }],
        [{ conditions: LEVELS, to: { base: 10, bar: 5, to: 20 } }], [{ conditions: LEVELS, to: '25/' }], [{ conditions: LEVELS, to: 101 }], [{ conditions: 'x', to: 25 }], [{ conditions: [], to: 25 }],
    ]) {
        const r = await go(['--agreement', with_(circles), '--execute'], makeOrientPlatform({ rows: editable(1) }));
        assert.equal(r.code, 2, `${JSON.stringify(circles).slice(0, 80)}: ${r.err}`);
        assert.equal(creates(r.platform).length, 0);
    }
});

test('circles: the filter answer is read strictly — a shape that is not the page code\'s is SCHEMA_MISMATCH, and an answer without a group is read as "no condition is possible", never as permission', async () => {
    const cases = {
        'headers a text': { headers: 'x' },
        'a group that is a text': { headers: ['x'] },
        'a group without a name': { headers: [{ header: [] }] },
        'a group without header': { headers: [{ name: 'g' }] },
        'a field that is a text': { headers: [{ name: 'g', header: ['x'] }] },
        'a field_name that is a number': { headers: [{ name: 'g', header: [{ name: 'a', field_name: 7 }] }] },
        'a value that is a boolean': { headers: [{ name: 'g', header: [{ name: 'a', field_name: 'f', value: true }] }] },
        'invalid that is a text': { headers: [{ name: 'g', header: [{ name: 'a', field_name: 'f', value: '1', invalid: 'x' }] }] },
        'children that are not a list': { headers: [{ name: 'g', header: [{ name: 'a', children: {} }] }] },
    };
    for (const [label, filter] of Object.entries(cases)) {
        const p = makeOrientPlatform({ rows: editable(1), filter });
        const r = closed(await go(['--agreement', agreement({ circles: [CIRCLE_B], targets: [{ id: pid(1), to: 10 }] }), '--execute'], p));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.equal(creates(p).length, 0, label);
    }
    const empty = makeOrientPlatform({ rows: editable(1), filter: { headers: [] } });
    const r = closed(await go(['--agreement', agreement({ circles: [CIRCLE_B], targets: [{ id: pid(1), to: 10 }] })], empty));
    assert.equal(r.code, 2, 'an empty filter lists no field: every condition is unknown');
    assert.match(r.err, /unknown condition field "fans_gender" \(the filter's field names: \(the filter lists no field\)\)/);
    // a numeric option value is read as the page reads it (String)
    const numeric = makeOrientPlatform({ rows: editable(1), filter: { headers: [{ name: '粉丝', header: [{ name: '粉丝性别', type: 'ratio', field_name: 'fans_gender', children: [{ name: '男', value: 1 }, { name: '女', value: 2 }] }] }] } });
    const n = closed(await go(['--agreement', agreement({ circles: [{ conditions: { fans_gender: 2 }, to: 25 }], targets: [{ id: pid(1), to: 10 }] }), '--execute'], numeric));
    assert.equal(n.code, 0, n.err);
    assert.deepEqual(creates(numeric)[0].body.condition_circle_strategy[0].condition_circle_info, { fans_gender: '2' });
});

// ---------------------------------------------------------------------------------------------------------------------
// The conversion, one function at a time (the page's modules 328844 and 513201 and 785326)

test('conversion: filterModels / circleDefaults / circleInfoOf / isNarrowing do what the page\'s code does', () => {
    const m = models();
    const kinds = m.map((x) => x.kind);
    assert.deepEqual(kinds, ['enum', 'enum', 'agg', 'agg', 'cascade'], 'level, category, the sales group (its two fields merged into a range), the fans group (an agg of two enums), the city');
    assert.deepEqual(m[2].items.map((x) => x.kind), ['range']);
    assert.equal(m[2].items[0].bottomFieldName, 'sales_30d_bottom');
    assert.deepEqual(m[2].items[0].bottomOptions.map((o) => o.value), ['0', '5000', '10000'], 'a range keeps the options without "-1"');
    assert.deepEqual(m[0].options.map((o) => o.value), ['-1', '1', '2', '3'], 'an enum always has its 不限');
    assert.equal(m[0].multiple, true, 'the group\'s type checkbox makes it a multiple choice');
    assert.equal(m[1].displayAs, 'select');
    assert.deepEqual(circleDefaults(m), { kol_level: ['1', '2', '3'], category: ['10', '20', '30'], gmv_bottom: '0', gmv_top: '50000' });
    assert.deepEqual([...fieldIndex(m).keys()], ['author_level_new', 'main_cate_new', 'sales_30d_bottom', 'sales_30d_top', 'fans_gender', 'fans_age', 'fans_city_code']);
    assert.deepEqual(filterModels([]), []);
    assert.deepEqual(filterModels(undefined), []);
    // a disabled option is not a default
    const disabled = filterModels([{ name: '达人等级', type: 'checkbox', header: [{ name: 'LV1', field_name: 'author_level_new', value: '1' }, { name: 'LV2', field_name: 'author_level_new', value: '2', invalid: true }] }]);
    assert.deepEqual(circleDefaults(disabled), { kol_level: ['1'] });
    const defaults = circleDefaults(m);
    // d4: lists of numbers, -1 and empty dropped, a band's bound a number, the rest as given, the defaults for what is unset
    assert.deepEqual(circleInfoOf({ author_level_new: ['1', '-1', ''], main_cate_new: [20], sales_30d_bottom: '5000', sales_30d_top: ['10000', 'x'], fans_gender: '1' }, defaults),
        { kol_level: [1], category: [20], gmv_bottom: 5000, gmv_top: 10000, fans_gender: '1' });
    assert.deepEqual(circleInfoOf({ author_level_new: ['-1'], sales_30d_bottom: '-1', sales_30d_top: '' }, defaults), { kol_level: [1, 2, 3], category: [10, 20, 30], gmv_bottom: 0, gmv_top: 50000 }, 'unset keys are the defaults');
    assert.deepEqual(circleInfoOf({ author_level_new: ['x'] }, null), {}, 'without defaults nothing is filled, and a list with no number is dropped');
    assert.deepEqual(circleInfoOf({ fans_gender: undefined, fans_age: ['1'] }, { kol_level: [] }), { fans_age: ['1'] }, 'an undefined is skipped; an empty default fills nothing');
    assert.deepEqual(circleInfoOf({ sales_30d_bottom: 'x' }, { gmv_bottom: '-1' }), {}, 'NaN is dropped and "-1" is no default');
    // Es: narrows when some value says something that is not the default
    assert.equal(isNarrowing({ kol_level: [1, 2, 3], category: [10, 20, 30], gmv_bottom: 0, gmv_top: 50000 }, defaults), false);
    assert.equal(isNarrowing({ kol_level: [1, 2], category: [10, 20, 30], gmv_bottom: 0, gmv_top: 50000 }, defaults), true);
    assert.equal(isNarrowing({ kol_level: [1, 2, 3], category: [10, 20, 30], gmv_bottom: 5000, gmv_top: 50000 }, defaults), true);
    assert.equal(isNarrowing({ kol_level: [3, 2, 1], category: [30, 10, 20], gmv_bottom: 0, gmv_top: 50000 }, defaults), false, 'the order of the levels is not a condition');
    assert.equal(isNarrowing({ fans_gender: '2' }, defaults), true);
    assert.equal(isNarrowing({ fans_gender: '-1' }, defaults), false);
    assert.equal(isNarrowing({ fans_gender: '' }, defaults), false);
    assert.equal(isNarrowing({ fans_age: [] }, defaults), false);
    assert.equal(isNarrowing({ fans_age: ['1'] }, defaults), true);
    assert.equal(isNarrowing({ x: null }, defaults), false);
    assert.equal(isNarrowing({ x: Number.NaN }, defaults), false);
    assert.equal(isNarrowing({ x: 0 }, defaults), true);
    assert.equal(isNarrowing({}, defaults), false);
    assert.equal(isNarrowing(null, defaults), false);
    assert.equal(isNarrowing({ kol_level: [1, 2, 3] }, undefined), true, 'without defaults a list is a condition');
    // circleFromConditions: converted and checked together
    const ok = circleFromConditions(LEVELS, m, defaults, 'circle 1');
    assert.deepEqual(ok.info, INFO_A);
    assert.deepEqual(ok.values, { author_level_new: ['1', '2'], sales_30d_bottom: '5000' });
});

test('conversion: canonicalCondition / conditionKey / conditionDifferences — a digit text is the number it spells, a list is sorted, a null member is no condition, a key is told by its name', () => {
    assert.deepEqual(canonicalCondition({ b: ['3', 1, '2'], a: '5000', c: null, d: undefined, e: 'x', f: true }), { a: 5000, b: [1, 2, 3], e: 'x', f: true });
    assert.deepEqual(canonicalCondition([[2, 1], 'b', '10', 9, 'a', true]), [9, 10, 'a', 'b', true, [1, 2]], 'numbers first (a digit text is a number), then texts, booleans, and nested lists last, each sorted');
    assert.equal(canonicalCondition('007'), 7);
    assert.equal(canonicalCondition('1.5'), 1.5);
    assert.equal(canonicalCondition('-1'), -1);
    assert.equal(canonicalCondition(' 5'), ' 5', 'a text with a space is a text');
    assert.equal(canonicalCondition('abc'), 'abc');
    assert.equal(canonicalCondition(null), null);
    assert.equal(canonicalCondition(7), 7);
    assert.equal(conditionKey(INFO_A), conditionKey({ gmv_top: '50000', category: ['30', '20', '10'], gmv_bottom: '5000', kol_level: [2, '1'] }), 'the same conditions written another way');
    assert.notEqual(conditionKey(INFO_A), conditionKey({ ...INFO_A, kol_level: [1, 2, 3] }));
    assert.notEqual(conditionKey({ a: 1 }), conditionKey({ a: 1, b: 2 }));
    assert.equal(conditionKey({ a: 1, b: null }), conditionKey({ a: 1 }), 'a null member is no condition');
    assert.deepEqual(conditionDifferences(INFO_A, { ...INFO_A, kol_level: [1], extra: 1, gmv_top: null }), ['extra', 'gmv_top', 'kol_level']);
    assert.deepEqual(conditionDifferences(INFO_A, INFO_A), []);
    assert.deepEqual(conditionDifferences(INFO_A, undefined), ['category', 'gmv_bottom', 'gmv_top', 'kol_level'], 'a missing side is an empty one');
});

test('input: a number is canonical — no leading zeros, whole, in range; the public end takes "long" only', () => {
    for (const bad of ['007', '00', '0x1', '1e1', '1.5', ' ', '', '-1', '101']) assert.throws(() => wholeNumber(bad, 'x'), /must be a whole number from 0 to 100/, bad);
    assert.equal(wholeNumber('0', 'x'), 0);
    assert.equal(wholeNumber(' 25 ', 'x'), 25);
    assert.throws(() => parseCommission('025', 'x'), /must be a whole number/);
    assert.throws(() => parseCommission('20/030', 'x'), /must be a whole number/);
    assert.throws(() => parseCommission({ base: '010', bar: '5', to: '20' }, 'x'), /must be a whole number/);
    assert.deepEqual(publicEndOf(undefined), { text: LONG_TERM, long: true });
    assert.deepEqual(publicEndOf(' long '), { text: LONG_TERM, long: true });
    assert.deepEqual(publicEndOf(LONG_TERM), { text: LONG_TERM, long: true });
    assert.throws(() => publicEndOf('2026-12-31 23:59:59'), /佣金策略为公开分层佣金时不允许设置结束时间/);
    assert.deepEqual(publicEndOf(null, 'x'), { text: LONG_TERM, long: true }, 'null is "nothing"');
});

// ---------------------------------------------------------------------------------------------------------------------
// Which products the mode is offered for

test('selection: no product with a public commission → the default is required (a missing --to is blocked) and circles are optional', async () => {
    const need = makeOrientPlatform({ rows: editable(1, 2) });
    const a = closed(await go(['--agreement', agreement({ circles: [CIRCLE_B] }), '--execute'], need));
    assert.equal(a.code, 1);
    assert.match(item(a, pid(1)).detail, /the default \(其余达人\) strategy is required for products without a public commission — give --to/);
    assert.equal(creates(need).length, 0);
    const none = makeOrientPlatform({ rows: editable(1, 2) });
    const b = closed(await go(['--id', ids(1, 2), '--to', '20/30', '--execute'], none));
    assert.equal(b.code, 0, 'a default alone, without circles');
    assert.deepEqual(creates(none)[0].body.condition_circle_strategy, []);
    assert.equal(b.json().layered.mode, 'editable');
});

test('selection: every product with a public commission and none with circles → the default is READ-ONLY: all_kol_strategy {}, at least one circle, --to refused', async () => {
    const p = makeOrientPlatform({ rows: readonly(1, 2) });
    const r = closed(await go(['--agreement', agreement({ circles: [CIRCLE_A, CIRCLE_B], adRequirement: [2] }), '--execute'], p));
    assert.equal(r.code, 0, r.err);
    const body = creates(p)[0].body;
    assert.deepEqual(body.all_kol_strategy, {});
    assert.equal(JSON.stringify(info(body.condition_circle_strategy)), JSON.stringify([INFO_A, INFO_B]));
    assert.equal(r.json().layered.mode, 'readonly');
    assert.deepEqual(r.json().items.map((i) => i.outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
    assert.match(item(r, pid(1)).detail, /Checked unchanged: promotionId, strategyId, cosRatio/, 'a read-only default must not move');
    // --to is refused
    const to = makeOrientPlatform({ rows: readonly(1, 2) });
    const a = closed(await go(['--agreement', agreement({ circles: [CIRCLE_B], targets: [{ id: pid(1), to: 10 }, { id: pid(2), to: 10 }] }), '--execute'], to));
    assert.equal(a.code, 1);
    assert.match(item(a, pid(1)).detail, /the default \(其余达人\) strategy is read-only here: --to is refused/);
    assert.equal(creates(to).length, 0);
    // at least one circle is needed
    const noCircle = makeOrientPlatform({ rows: readonly(1) });
    const b = closed(await go(['--id', pid(1), '--to', '20/30', '--execute'], noCircle));
    assert.match(item(b, pid(1)).detail, /the default \(其余达人\) strategy is read-only here: --to is refused/);
    assert.match(item(b, pid(1)).detail, /请至少添加一条圈选达人策略: with a read-only default the request needs at least one circle/, 'both reasons are said');
    // no circle and no default: there is nothing to create
    assert.match(usage(await go(['--agreement', tmpFile({ targets: [{ id: pid(1) }], end: 'long' })], makeOrientPlatform())).err, /--to is required: the default commission/);
    assert.match(usage(await go(['--id', pid(1)], makeOrientPlatform())).err, /--to is required/);
});

test('selection: a product with circles, or a selection of products with and without a public commission, is blocked — the page disables 公开分层佣金 (指定达人佣金 stays possible)', async () => {
    const circles = makeOrientPlatform({ rows: editable(1, 2), data: (rows) => Object.fromEntries(rows.map((r) => [r.product_id, dataRow(r, r.product_id === pid(2) ? { bool_has_circle_strategy: true } : {})])) });
    const a = closed(await go(['--id', ids(1, 2), '--to', '20/30', '--execute'], circles));
    assert.equal(a.code, 1);
    assert.match(item(a, pid(1)).detail, new RegExp(`product ${pid(2)} already has circle strategies \\(bool_has_circle_strategy\\).*商品已设置公开招募佣金，仅支持新增指定达人.*promotion-strategy-create-designated`));
    assert.equal(creates(circles).length, 0);
    const mixed = makeOrientPlatform({ rows: [row(1), noStrategyRow(2)] });
    const b = closed(await go(['--agreement', agreement({ circles: [CIRCLE_B] }), '--execute'], mixed));
    assert.match(item(b, pid(1)).detail, new RegExp(`the selection is mixed — product ${pid(1)} has a public commission and the others have none`));
    assert.equal(creates(mixed).length, 0);
    // a single product follows the same rule
    const single = makeOrientPlatform({ rows: editable(1), data: (rows) => Object.fromEntries(rows.map((r) => [r.product_id, dataRow(r, { bool_has_circle_strategy: true })])) });
    const c = closed(await go(['--id', pid(1), '--to', '20/30'], single));
    assert.equal(item(c, pid(1)).blocked, true);
    // the rule as a function
    const rows = (...x) => x.map(([productId, cosRatio, hasCircle]) => ({ productId, cosRatio, hasCircle }));
    assert.equal(publicModeOf(rows(['a', -1, false], ['b', -1, false])).mode, 'editable');
    assert.equal(publicModeOf(rows(['a', 5, false], ['b', 0, false])).mode, 'readonly', 'a commission of 0 is above -1');
    assert.equal(publicModeOf(rows(['a', 5, false])).mode, 'readonly');
    assert.equal(publicModeOf(rows(['a', -1, false], ['b', 5, false])).mode, 'blocked');
    assert.equal(publicModeOf(rows(['a', -1, true])).mode, 'blocked');
    assert.equal(publicModeOf(rows(['a', 5, true], ['b', 5, false])).mode, 'blocked');
});

test('selection: the rows of the table and the create form must agree about "has a public commission", the subsidy agreement is never signed, and the page\'s other gates hold', async () => {
    const disagree = makeOrientPlatform({ rows: editable(1), data: (rows) => Object.fromEntries(rows.map((r) => [r.product_id, dataRow(r, { cos_ratio: 22 })])) });
    const a = closed(await go(['--id', pid(1), '--to', '20/30', '--execute'], disagree));
    assert.match(item(a, pid(1)).detail, /the 已推广商品 row shows none \(strategy_id absent, cos_ratio -1\) while the create form's product has one \(cos_ratio 22\): the two reads disagree/);
    assert.equal(creates(disagree).length, 0);
    // a row that carries a strategy_id counts as having an all-creator strategy whatever its cos_ratio says (the command's own reading: strategy_id OR a cos_ratio above -1): the form saying none disagrees
    const withId = noStrategyRow(1);
    withId.strategy_id = strat(1);
    const same = makeOrientPlatform({ rows: [withId] });
    const sid = closed(await go(['--id', pid(1), '--to', '20/30', '--execute'], same));
    assert.match(item(sid, pid(1)).detail, /the 已推广商品 row shows a public commission \(strategy_id (\d+|<digits>), cos_ratio -1\) while the create form's product has none \(cos_ratio -1\): the two reads disagree/);
    assert.equal(creates(same).length, 0);
    const subsidy = makeOrientPlatform({ rows: editable(1, 2), data: (rows) => Object.fromEntries(rows.map((r) => [r.product_id, dataRow(r, r.product_id === pid(1) ? { need_show_subsidy_agreement: true } : {})])) });
    const b = closed(await go(['--id', ids(1, 2), '--to', '20/30', '--execute'], subsidy));
    assert.match(item(b, pid(1)).detail, /asks for the 《精选联盟服务协议补充协议》.*never signs an agreement/);
    assert.equal(item(b, pid(2)).outcome, 'VERIFIED_SUCCESS');
    assert.ok(!subsidy.log.some((l) => /shop_agreement/.test(l)));
    const status = makeOrientPlatform({ rows: [noStrategyRow(1), noStrategyRow(2, { status: 4 })] });
    const c = closed(await go(['--id', ids(1, 2), '--to', '20/30', '--execute'], status));
    assert.match(item(c, pid(2)).detail, /status 4 \(抖店下架\): the page's 批量新增策略 is enabled only for status 2 and 3/);
    assert.equal(creates(status)[0].body.product_ids, pid(1));
    const absent = makeOrientPlatform({ rows: editable(1, 2), data: (rows) => Object.fromEntries(rows.filter((r) => r.product_id === pid(1)).map((r) => [r.product_id, dataRow(r)])) });
    const d = closed(await go(['--id', ids(1, 2), '--to', '20/30', '--execute'], absent));
    assert.match(item(d, pid(2)).detail, /not among the products the create form gets \(getPromotionData\)/);
    const sample = makeOrientPlatform({ rows: [noStrategyRow(1, { apply_sample_conf: { ...row(1).apply_sample_conf, match_sample: false } })] });
    const e = closed(await go(['--id', pid(1), '--to', '20/30'], sample));
    assert.match(item(e, pid(1)).detail, /WARNING 样品规则: match_sample is false/);
    assert.equal(item(e, pid(1)).blocked, false);
    // getPromotionData must say what the page decides on: cos_ratio, bool_has_circle_strategy (need_show_subsidy_agreement is read by truthiness: absent is no agreement, as in the first real answer)
    for (const missing of ['cos_ratio', 'bool_has_circle_strategy']) {
        const p = makeOrientPlatform({ rows: editable(1), data: (rows) => { const d = dataRow(rows[0]); delete d[missing]; return { [rows[0].product_id]: d }; } });
        const r = await go(['--id', pid(1), '--to', '20/30', '--execute'], p);
        assert.equal(r.code, 1, missing);
        assert.match(r.err, new RegExp(`SCHEMA_MISMATCH.*no "${missing}"`), missing);
        assert.equal(creates(p).length, 0);
    }
});

// ---------------------------------------------------------------------------------------------------------------------
// The page's bounds for a public strategy row

test('bounds: the highest lower_limit to the lowest upper_limit of the cos_ratio_limit entries; with none, the highest low-commission minimum (1 without) to 80', async () => {
    assert.deepEqual(publicBounds([{ lower: 3, upper: 60 }, { lower: 5, upper: 50 }], [null]).ratio, { min: 5, max: 50 });
    assert.deepEqual(publicBounds([], [null, 4, 2]).ratio, { min: 4, max: 80 });
    assert.deepEqual(publicBounds([], [null]).ratio, { min: 1, max: 80 });
    assert.deepEqual(publicBounds([], []).ratio, { min: 1, max: 80 });
    const limits = { cos_ratio_limit: { [pid(1)]: { lower_limit: 3, upper_limit: 60 }, [pid(2)]: { lower_limit: 5, upper_limit: 50 } } };
    const p = makeOrientPlatform({ rows: editable(1, 2), limits });
    const a = closed(await go(['--id', ids(1, 2), '--to', '51/30'], p));
    assert.match(item(a, pid(1)).detail, /the default \(其余达人\) strategy: 日常佣金 51 is outside the page's range 5-50 \(the products' cos_ratio_limit: 5 to 50\)/);
    const b = closed(await go(['--id', ids(1, 2), '--to', '20/4'], makeOrientPlatform({ rows: editable(1, 2), limits })));
    assert.match(item(b, pid(1)).detail, /投放期佣金 4 is outside the page's range 5-50/);
    const c = closed(await go(['--id', ids(1, 2), '--to', '20/30'], makeOrientPlatform({ rows: editable(1, 2), limits })));
    assert.equal(item(c, pid(1)).blocked, false);
    // a circle's commission is held to the same range; with no limit entry the low-commission minimum of the form's rows is the floor (the default dataRow carries 2)
    const d = closed(await go(['--agreement', agreement({ circles: [{ conditions: { fans_gender: '2' }, to: 1 }], targets: [{ id: pid(1), to: 10 }, { id: pid(2), to: 10 }] })], makeOrientPlatform({ rows: editable(1, 2) })));
    assert.match(item(d, pid(1)).detail, /circle 1: the commission 1 is outside the page's range 2-80 \(no cos_ratio_limit answered: the highest low-commission minimum \(2\) to 80\)/);
    // a read-only default is not held to the range (it is not sent)
    const e = closed(await go(['--agreement', agreement({ circles: [{ conditions: { fans_gender: '2' }, to: 30 }] })], makeOrientPlatform({ rows: readonly(1, 2), limits: { cos_ratio_limit: { [pid(1)]: { lower_limit: 5, upper_limit: 50 } } } })));
    assert.equal(item(e, pid(1)).blocked, false);
    // the answer's entries are read strictly
    for (const bad of [{ cos_ratio_limit: [] }, { cos_ratio_limit: { [pid(1)]: { lower_limit: 1 } } }, { cos_ratio_limit: { [pid(1)]: { lower_limit: '1', upper_limit: 80 } } }]) {
        const r = await go(['--id', pid(1), '--to', '20/30'], makeOrientPlatform({ rows: editable(1), limits: bad }));
        assert.equal(r.code, 1);
        assert.match(r.err, /SCHEMA_MISMATCH/);
    }
});

// ---------------------------------------------------------------------------------------------------------------------
// The read-back of the circles

test('read-back: the circles are the new kind-3 strategies of the drawer — exactly the requested ones by commission and end — and the default is read through the row', async () => {
    const before = [{ productId: pid(1), row: strategyRow(1, { valid_kol_range: 3, source: 5 }) }];
    const p = makeOrientPlatform({ rows: editable(1, 2), strategies: before });
    const file = agreement({ circles: [CIRCLE_A, CIRCLE_B], targets: [{ id: pid(1), to: 10 }, { id: pid(2), to: 10 }] });
    const r = closed(await go(['--agreement', file, '--execute'], p));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().items.map((i) => i.outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
    assert.equal(p.strategyReads.length > 0, true);
    const made = r.json().createdStrategies.filter((s) => s.productId === pid(1));
    assert.deepEqual(made.map((s) => [s.kind, s.type, s.ratio, s.second, s.endTime]), [[3, 3, 20, 30, '3000-01-01 00:00:00'], [3, 1, 25, 0, '3000-01-01 00:00:00']]);
    assert.deepEqual(made.map((s) => s.conditions), [INFO_A, INFO_B], 'the conditions the drawer gave back are in the result');
    assert.match(item(r, pid(1)).observedValue, /an all-creator strategy \(the default, 其余达人\) with fixed commission 10%.*2 new circle strategies \(kind 3: double commission 20% \(日常\) \/ 30% \(投放期\); fixed commission 25%; long-term\)/);
    assert.match(r.json().undoHint, /promotion-strategy-state --product .*promotion-strategy-close.*promotion-strategy-recover.*promotion-strategy-delete/s);
});

test('read-back: a missing or extra or wrong circle, a new strategy of another kind, a wrong end and a list that is not complete are reported, never a success', async () => {
    const file = agreement({ circles: [CIRCLE_A, CIRCLE_B], targets: [{ id: pid(1), to: 10 }] });
    const run = async (opts, re) => {
        const p = makeOrientPlatform({ rows: editable(1), ...opts });
        const r = closed(await go(['--agreement', file, '--execute'], p));
        assert.equal(item(r, pid(1)).outcome, 'ACCEPTED_UNVERIFIED', JSON.stringify(item(r, pid(1)).detail));
        assert.match(item(r, pid(1)).detail, re);
        assert.equal(r.code, 1);
        return r;
    };
    await run({ mutate: ({ kind, index, strategy }) => (strategy.cos_ratio.cos_ratio === 25 ? false : undefined) }, /the new circle strategies are strategy \d+ \(kind 3.*not the 2 requested/);
    await run({ mutate: ({ strategy }) => { if (strategy.cos_ratio.cos_ratio === 25) strategy.cos_ratio.cos_ratio = 26; } }, /the new circle strategies are .* not the 2 requested/);
    await run({ mutate: ({ strategy }) => { strategy.end_time = '2026-12-31 23:59:59'; } }, /the new circle strategies are .* not the 2 requested/);
    await run({ mutate: ({ strategy }) => { if (strategy.cos_ratio.cos_ratio === 25) strategy.valid_kol_range = 2; } }, /1 new strateg(y|ies) of another kind appeared: strategy \d+ \(kind 2/);
    await run({ mutate: ({ strategy }) => { strategy.status = 2; } }, /has status 2 \(已结束\), not 1 \(生效中\) or 4 \(待生效\)/);
    await run({ write: 'ignored' }, /the new circle strategies are none, not the 2 requested/);
    // a default that did not apply is not a success either
    await run({ afterCreate: (st) => { st.rows[0].cos_ratio = -1; st.rows[0].strategy_id = undefined; delete st.rows[0].strategy_id; } }, /the row shows no all-creator strategy after the write; the row's commission is -1, not 10/);
    // a read-only default that moves is a side effect
    const ro = makeOrientPlatform({ rows: readonly(1), afterCreate: (st) => { st.rows[0].cos_ratio = 99; st.rows[0].cos_info.cos_ratio = 99; } });
    const r = closed(await go(['--agreement', tmpFile({ circles: [CIRCLE_B], targets: [{ id: pid(1) }] }), '--execute'], ro));
    assert.equal(item(r, pid(1)).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(r, pid(1)).detail, /cosRatio: 22 -> 99/);
    // two circles with the same values cannot be told apart, and a drawer that grows beyond its answer is not complete
    let after = false;
    const grows = makeOrientPlatform({
        rows: editable(1), afterCreate: () => { after = true; },
        override: (payload) => {
            if (!after || !payload.url.includes('/pc/api/strategy/getStrategyList')) return undefined;
            return rawAnswer(payload, { st: 0, code: 0, msg: '', data: [], total: 5, extra: {} });
        },
    });
    const g = closed(await go(['--agreement', file, '--execute'], grows));
    assert.equal(item(g, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(g, pid(1)).detail, /the strategy list after the write is not known to be complete/);
});

test('read-back: the 投放内容要求 of a new double circle strategy is compared when the row gives it back', async () => {
    const file = agreement({ circles: [CIRCLE_A], adRequirement: [1, 3], targets: [{ id: pid(1), to: 10 }] });
    const ok = closed(await go(['--agreement', file, '--execute'], makeOrientPlatform({ rows: editable(1) })));
    assert.equal(item(ok, pid(1)).outcome, 'VERIFIED_SUCCESS');
    const other = closed(await go(['--agreement', file, '--execute'], makeOrientPlatform({ rows: editable(1), mutate: ({ strategy }) => { strategy.strategy_info.ad_requirement = [2]; } })));
    assert.match(item(other, pid(1)).detail, /has 投放内容要求 2 本人口播, not 1 真人出镜, 3 必须原创/);
    const gone = closed(await go(['--agreement', file, '--execute'], makeOrientPlatform({ rows: editable(1), mutate: ({ strategy }) => { delete strategy.strategy_info; } })));
    assert.equal(item(gone, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(gone, pid(1)).detail, /not everything could be compared: the 投放内容要求 of strategy \d+ is not given back/);
});

test('read-back: a circle is judged by its conditions too — the drawer\'s condition_circle_info must be the sent one (numbers and digit texts alike, lists in any order); other conditions are no success; a row without them is "conditions not compared"', async () => {
    const file = agreement({ circles: [CIRCLE_A, CIRCLE_B], targets: [{ id: pid(1), to: 10 }] });
    // what the drawer keeps of a circle's conditions, changed on a copy (the object the fake stores is the one of the recorded body)
    const given = (change) => ({ mutate: ({ strategy }) => { const c = structuredClone(strategy.circle_condition.condition_circle_info); change(c); strategy.circle_condition = { condition_circle_info: c }; } });
    const run = async (opts) => closed(await go(['--agreement', file, '--execute'], makeOrientPlatform({ rows: editable(1), ...opts })));
    // as sent
    assert.equal(item(await run({}), pid(1)).outcome, 'VERIFIED_SUCCESS');
    // the same conditions written another way — digit texts for numbers, lists in another order — are the same conditions
    const same = await run(given((c) => {
        if (c.kol_level) c.kol_level = [...c.kol_level].reverse().map(String);
        if (typeof c.gmv_bottom === 'number') c.gmv_bottom = String(c.gmv_bottom);
        if (c.category) c.category = [...c.category].reverse();
    }));
    assert.equal(item(same, pid(1)).outcome, 'VERIFIED_SUCCESS', JSON.stringify(item(same, pid(1)).detail));
    // another condition: a level more in the first circle, a gender less in the second — each circle is named by what differs
    const other = await run(given((c) => { if (c.kol_level) c.kol_level = [1, 2, 3]; if (c.fans_gender) delete c.fans_gender; }));
    assert.equal(item(other, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(other.code, 1);
    assert.match(item(other, pid(1)).detail, /strategy \d+ carries other conditions than the circle of its values that was requested \(circle_condition\.condition_circle_info differs in: kol_level\)/);
    assert.match(item(other, pid(1)).detail, /strategy \d+ carries other conditions than the circle of its values that was requested \(circle_condition\.condition_circle_info differs in: fans_gender\)/);
    // a row that carries no conditions at all (or something that is not an object): nothing to compare — not a success, and not a mismatch either
    for (const [label, change] of [['absent', (st) => { delete st.circle_condition; }], ['a list', (st) => { st.circle_condition = { condition_circle_info: [1] }; }], ['a text', (st) => { st.circle_condition = { condition_circle_info: 'x' }; }]]) {
        const none = await run({ mutate: ({ strategy }) => { change(strategy); } });
        assert.equal(item(none, pid(1)).outcome, 'ACCEPTED_UNVERIFIED', label);
        assert.match(item(none, pid(1)).detail, /not everything could be compared: conditions not compared: strategy \d+, strategy \d+ give back no circle_condition\.condition_circle_info/, label);
        assert.doesNotMatch(item(none, pid(1)).detail, /carries other conditions/, label);
    }
    // one row without them and one with other ones: the difference is reported first
    let n = 0;
    const mixed = await run({ mutate: ({ strategy }) => { n += 1; if (n === 1) delete strategy.circle_condition; else { const c = structuredClone(strategy.circle_condition.condition_circle_info); c.kol_level = [3]; strategy.circle_condition = { condition_circle_info: c }; } } });
    assert.equal(item(mixed, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(mixed, pid(1)).detail, /carries other conditions than the circle of its values that was requested/);
    // two circles of the same values are told apart by their conditions, in whatever order the drawer lists them; a circle that lost its own conditions is not matched by the other's
    const twin = agreement({ circles: [{ conditions: { fans_gender: '1' }, to: 25 }, { conditions: { fans_gender: '2' }, to: 25 }], targets: [{ id: pid(1), to: 10 }] });
    const reversed = closed(await go(['--agreement', twin, '--execute'], makeOrientPlatform({ rows: editable(1), afterCreate: (st) => { st.strategies.reverse(); } })));
    assert.equal(item(reversed, pid(1)).outcome, 'VERIFIED_SUCCESS');
    const lost = closed(await go(['--agreement', twin, '--execute'], makeOrientPlatform({ rows: editable(1), ...given((c) => { c.fans_gender = '1'; }) })));
    assert.equal(item(lost, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(lost, pid(1)).detail, /strategy \d+ carries other conditions than the circle of its values that was requested \(circle_condition\.condition_circle_info differs in: fans_gender\)/);
    // a circle whose VALUES are wrong is reported as before, by its values
    const values = await run({ mutate: ({ strategy }) => { if (strategy.cos_ratio.cos_ratio === 25) strategy.cos_ratio.cos_ratio = 26; } });
    assert.match(item(values, pid(1)).detail, /the new circle strategies are .* not the 2 requested/);
});

test('read-back: the 投放内容要求 of a double default is read through the new kind-1 strategy of the drawer — another one, none given back or no such strategy is no success; two new all-creator strategies are reported', async () => {
    const argv = ['--id', pid(1), '--to', '20/30', '--ad-requirement', '1,3', '--execute'];
    const run = async (opts, args = argv) => closed(await go(args, makeOrientPlatform({ rows: editable(1), ...opts })));
    const ok = await run({ defaultInDrawer: true });
    assert.equal(item(ok, pid(1)).outcome, 'VERIFIED_SUCCESS', JSON.stringify(item(ok, pid(1)).detail));
    assert.deepEqual(ok.json().createdStrategies.map((x) => [x.kind, x.type, x.ratio, x.second]), [[1, 3, 20, 30]], 'the default is among the new strategies of the result');
    const other = await run({ defaultInDrawer: true, mutate: ({ kind, strategy }) => { if (kind === 1) strategy.strategy_info.ad_requirement = [2]; } });
    assert.equal(item(other, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(other, pid(1)).detail, /the default strategy \d+ has 投放内容要求 2 本人口播, not 1 真人出镜, 3 必须原创/);
    const empty = await run({ defaultInDrawer: true, mutate: ({ kind, strategy }) => { if (kind === 1) strategy.strategy_info.ad_requirement = []; } });
    assert.match(item(empty, pid(1)).detail, /the default strategy \d+ has 投放内容要求 none, not 1 真人出镜, 3 必须原创/);
    const gone = await run({ defaultInDrawer: true, mutate: ({ kind, strategy }) => { if (kind === 1) delete strategy.strategy_info; } });
    assert.equal(item(gone, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(gone, pid(1)).detail, /not everything could be compared: the 投放内容要求 of the default strategy \d+ is not given back/);
    const absent = await run({});
    assert.equal(item(absent, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(absent, pid(1)).detail, /not everything could be compared: the new default \(all-creator\) strategy is not in the drawer's list, so its 投放内容要求 is not read back/);
    assert.equal(absent.code, 1);
    // two new all-creator strategies are not the one that was asked for
    const two = await run({ defaultInDrawer: 'two' });
    assert.equal(item(two, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(two, pid(1)).detail, /2 new all-creator strategies appeared, not one: strategy \d+ \(kind 1.*; strategy \d+ \(kind 1/);
    // nothing was asked for the requirement: the row decides, as it always did (the drawer is not needed), and a fixed default has no requirement to read
    const plain = await run({}, ['--id', pid(1), '--to', '20/30', '--execute']);
    assert.equal(item(plain, pid(1)).outcome, 'VERIFIED_SUCCESS');
    const fixed = await run({}, ['--agreement', agreement({ circles: [CIRCLE_B], targets: [{ id: pid(1), to: 10 }] }), '--execute']);
    assert.equal(item(fixed, pid(1)).outcome, 'VERIFIED_SUCCESS');
    // a default that was not being created (read-only) must not be joined by a new all-creator strategy
    const ro = closed(await go(['--agreement', tmpFile({ circles: [CIRCLE_B], targets: [{ id: pid(1) }] }), '--execute'], makeOrientPlatform({
        rows: readonly(1), afterCreate: (st) => { st.strategies.push({ productId: pid(1), row: strategyRow(900, { valid_kol_range: 1, status: 1, source: 1 }) }); },
    })));
    assert.equal(item(ro, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(ro, pid(1)).detail, /1 new all-creator strategy appeared although the default is not being created/);
});

test('low commission: in the shop\'s EFFECT period a value below the products\' highest low_cos_limit is refused after the range, in the WARNING period it is only said in the preview, in any other state nothing is added', async () => {
    const nav = (status) => layeredNavigation({ low_cos_config: { low_cos_status: status, low_cos_time: '20990101', low_cos_rule_url: 'https://example.invalid/rule' } });
    const limits = { cos_ratio_limit: { [pid(1)]: { lower_limit: 1, upper_limit: 80 }, [pid(2)]: { lower_limit: 1, upper_limit: 80 } } };
    // the products' low_cos_limit are 2 and 5: the floor of the form is the highest, 5
    const data = (rows) => Object.fromEntries(rows.map((r) => [r.product_id, dataRow(r, { low_cos_info: { low_cos_limit: r.product_id === pid(2) ? 5 : 2 } })]));
    const at = async (status, args) => closed(await go(args, makeOrientPlatform({ rows: editable(1, 2), navigation: nav(status), limits, data })));
    const FLOOR = /is below the low-commission minimum 5: the shop is in its low-commission effect period \(low_cos_status 2\) and the page rejects it \(最低佣金5%\)/;
    // the effect period: each value of the default and of every circle
    const a = await at(2, ['--id', ids(1, 2), '--to', '4/30']);
    assert.equal(item(a, pid(1)).blocked, true);
    assert.match(item(a, pid(1)).detail, /the default \(其余达人\) strategy: 日常佣金 4 is below the low-commission minimum 5: the shop is in its low-commission effect period \(low_cos_status 2\) and the page rejects it \(最低佣金5%\) \(the products' cos_ratio_limit: 1 to 80\)/);
    const b = await at(2, ['--id', ids(1, 2), '--to', '20/4']);
    assert.match(item(b, pid(1)).detail, /the default \(其余达人\) strategy: 投放期佣金 4 is below the low-commission minimum 5/);
    // (a fixed default without circles is the old create, which the layered rules never touch)
    assert.doesNotMatch(item(await at(2, ['--id', ids(1, 2), '--to', '4']), pid(1)).detail, /low-commission/);
    const c = await at(2, ['--agreement', agreement({ circles: [{ conditions: { fans_gender: '2' }, to: '30/3' }, { conditions: { fans_gender: '1' }, to: 2 }], targets: [{ id: pid(1), to: 10 }, { id: pid(2), to: 10 }] })]);
    assert.match(item(c, pid(1)).detail, /circle 1: 投放期佣金 3 is below the low-commission minimum 5.*circle 2: the commission 2 is below the low-commission minimum 5/);
    // the value that reaches the floor goes through, and the run sends it
    const ok = await at(2, ['--id', ids(1, 2), '--to', '5/5', '--execute']);
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual(ok.json().items.map((i) => i.outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
    assert.deepEqual(ok.json().layered.lowCommission, { status: 2, floor: 5, rule: 'effect period: a value below the floor is refused' });
    // a refused run sends nothing
    const refused = makeOrientPlatform({ rows: editable(1, 2), navigation: nav(2), limits, data });
    const r = closed(await go(['--id', ids(1, 2), '--to', '4/30', '--execute'], refused));
    assert.equal(r.code, 1);
    assert.equal(creates(refused).length, 0);
    // the range is judged FIRST, as the page does: a value outside it gets the range's sentence and not the floor's
    const outside = await at(2, ['--id', ids(1, 2), '--to', '0/30']);
    assert.match(item(outside, pid(1)).detail, /日常佣金 0 is outside the page's range 1-80/);
    assert.doesNotMatch(item(outside, pid(1)).detail, FLOOR);
    // the warning period: said in the preview and in a run, never refused
    const w = await at(1, ['--id', ids(1, 2), '--to', '4/30']);
    assert.equal(item(w, pid(1)).blocked, false);
    assert.match(item(w, pid(1)).detail, /; WARNING 低佣金门槛: the default \(其余达人\) strategy: 日常佣金 4 is below the low-commission minimum 5: the shop is in its low-commission warning period \(low_cos_status 1\), where the page only warns \(未达到最低佣金门槛 … 建议调整至5%以上\)/);
    assert.deepEqual(w.json().layered.lowCommission, { status: 1, floor: 5, rule: 'warning period: a value below the floor is only warned about' });
    const wr = await at(1, ['--id', ids(1, 2), '--to', '4/30', '--execute']);
    assert.equal(wr.code, 0, wr.err);
    assert.equal(creates(wr.platform).length, 1);
    const none = await at(1, ['--id', ids(1, 2), '--to', '6/30']);
    assert.doesNotMatch(item(none, pid(1)).detail, /WARNING 低佣金门槛/);
    // any other state (none, the platform's stop, an unknown one): the wrapper adds nothing
    for (const status of [0, 3, 9]) {
        const x = await at(status, ['--id', ids(1, 2), '--to', '1/30']);
        assert.equal(item(x, pid(1)).blocked, false, `status ${status}`);
        assert.doesNotMatch(item(x, pid(1)).detail, /low-commission/, `status ${status}`);
        assert.deepEqual(x.json().layered.lowCommission, { status, floor: 5, rule: 'not in a low-commission period: no floor' });
    }
    // a product without a low_cos_info counts as 1: no floor above the form's own minimum
    const bare = closed(await go(['--id', pid(1), '--to', '1/30'], makeOrientPlatform({
        rows: editable(1), navigation: nav(2), limits, data: (rows) => Object.fromEntries(rows.map((x) => { const d = dataRow(x); delete d.low_cos_info; return [x.product_id, d]; })),
    })));
    assert.equal(item(bare, pid(1)).blocked, false, 'the floor is 1 and the value is 1');
    assert.equal(bare.json().layered.lowCommission.floor, 1);
});

test('read-back: the answer — a business refusal, an error_strategy with an HTML reason (strategy_type 3), a lost answer, one send and no retry', async () => {
    const file = agreement({ circles: [CIRCLE_B], targets: [{ id: pid(1), to: 10 }, { id: pid(2), to: 10 }] });
    const errors = makeOrientPlatform({ rows: editable(1, 2), write: 'errors' });
    const a = closed(await go(['--agreement', file, '--execute'], errors));
    assert.equal(item(a, pid(1)).outcome, 'FAILED');
    assert.match(item(a, pid(1)).detail, /^达人 已在其他策略中 请<调整>后再提交 & 重试 \(strategy_type 3: 条件圈选达人\)/);
    assert.equal(creates(errors).length, 1);
    const refuse = makeOrientPlatform({ rows: editable(1, 2), write: 'refuse' });
    const b = closed(await go(['--agreement', file, '--execute'], refuse));
    assert.deepEqual(b.json().items.map((i) => i.outcome), ['FAILED', 'FAILED']);
    const lost = makeOrientPlatform({ rows: editable(1, 2), write: 'lost' });
    const c = closed(await go(['--agreement', file, '--execute'], lost));
    assert.deepEqual(c.json().items.map((i) => i.outcome), ['OBSERVED_DESIRED_STATE', 'OBSERVED_DESIRED_STATE']);
    assert.equal(creates(lost).length, 1);
    const wall = makeOrientPlatform({ rows: editable(1, 2), write: 'wall' });
    const d = closed(await go(['--agreement', file, '--execute'], wall));
    assert.equal(d.code, 76);
    assert.equal(creates(wall).length, 1);
});

test('run: the rows and drawers are read again just before the send, a preview sends no create and shows the request a run sends, --out is checked first', async () => {
    const file = agreement({ circles: [CIRCLE_B], targets: [{ id: pid(1), to: 10 }, { id: pid(2), to: 10 }] });
    let n = 0;
    const drift = makeOrientPlatform({ rows: editable(1, 2), drift: (st) => { n += 1; if (n === 2) st.rows[1].status = 4; } });
    const a = closed(await go(['--agreement', file, '--execute'], drift));
    assert.equal(item(a, pid(2)).outcome, 'STATE_CONFLICT');
    assert.equal(item(a, pid(1)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(creates(drift)[0].body.product_ids, pid(1));
    const pre = closed(await go(['--agreement', file], makeOrientPlatform({ rows: editable(1, 2) })));
    assert.equal(pre.json().executed, false);
    assert.equal(pre.json().request.body.condition_circle_strategy[0].condition_circle_info.fans_gender, '2');
    const run = closed(await go(['--agreement', file, '--execute'], makeOrientPlatform({ rows: editable(1, 2) })));
    assert.deepEqual(run.json().request, pre.json().request);
    assert.equal(run.json().sentAsDescribed, true);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-by-layered-out-'));
    usage(await go(['--agreement', file, '--out', path.join(dir, 'nope', 'x.json'), '--execute'], makeOrientPlatform()));
    usage(await go(['--agreement', file, '--transport', 'http', '--execute'], makeOrientPlatform()));
});

// ---------------------------------------------------------------------------------------------------------------------
// The builders, the filter scene and the files

test('builders: the two bodies as pure functions — key order, per-product arrays, null for a double commission\'s ladder_bar', () => {
    const body = orientCreateBody({ productIds: ['1', '2'], creators: [{ uid: '77', appId: 13 }], type: 3, values: [{ ratio: 5, bar: null, second: 9 }, { ratio: 6, bar: null, second: 8 }], ad: [2], endTime: 'T' });
    assert.equal(JSON.stringify(body), '{"is_check_swap":true,"product_ids":"1,2","all_kol_strategy":{},"condition_circle_strategy":[],"orient_kol_strategy":[{"user_info":[{"user_id":"77","app_id":13,"kol_source":1}],'
        + '"cos_ratio":[{"cos_ratio":5,"ladder_bar":null,"ladder_cos_ratio":9,"cos_ratio_type":3,"ad_requirement":[2]},{"cos_ratio":6,"ladder_bar":null,"ladder_cos_ratio":8,"cos_ratio_type":3,"ad_requirement":[2]}],'
        + '"cos_ratio_info":[{"cos_ratio":5,"ladder_cos_ratio":9,"cos_ratio_type":3,"ad_requirement":[2]},{"cos_ratio":6,"ladder_cos_ratio":8,"cos_ratio_type":3,"ad_requirement":[2]}],"end_time":"T"}]}');
    const fixed = orientCreateBody({ productIds: ['1'], creators: [{ uid: '77', appId: 1128 }], type: 1, values: [{ ratio: 5, bar: null, second: null }], ad: [3], endTime: 'T' });
    assert.deepEqual(fixed.orient_kol_strategy[0].cos_ratio[0], { cos_ratio: 5, ladder_bar: 0, ladder_cos_ratio: 0, cos_ratio_type: 1, ad_requirement: [] }, 'an ad requirement is for a double commission only');
    const noAd = orientCreateBody({ productIds: ['1'], creators: [], type: 3, values: [{ ratio: 5, bar: null, second: 9 }], endTime: 'T' });
    assert.deepEqual(noAd.orient_kol_strategy[0].cos_ratio[0].ad_requirement, [], 'a missing list is []');
    const pub = publicLayeredBody({ productIds: ['1', '2'], mode: 'readonly', def: { type: 1, ratio: 9, second: null }, circles: [{ info: { a: 1 }, type: 3, ratio: 5, second: 9 }], ad: [1] });
    assert.equal(JSON.stringify(pub), '{"is_check_swap":true,"product_ids":"1,2","all_kol_strategy":{},"orient_kol_strategy":[],"condition_circle_strategy":[{"condition_circle_info":{"a":1},"cos_ratio":[5,5],'
        + '"cos_ratio_info":[{"cos_ratio":5,"ladder_cos_ratio":9,"cos_ratio_type":3,"ad_requirement":[1]},{"cos_ratio":5,"ladder_cos_ratio":9,"cos_ratio_type":3,"ad_requirement":[1]}],"end_time":"3000-01-01 00:00:00"}]}');
    // the public builder takes no end: whatever a caller passes, the circles carry the page's long-term constant
    const noEnd = publicLayeredBody({ productIds: ['1'], mode: 'readonly', def: null, circles: [{ info: {}, type: 1, ratio: 5, second: null }], ad: [], endTime: '2026-12-31 23:59:59' });
    assert.equal(noEnd.condition_circle_strategy[0].end_time, '3000-01-01 00:00:00');
    const mixedAd = publicLayeredBody({ productIds: ['1'], mode: 'editable', def: { type: 1, ratio: 9, second: null }, circles: [{ info: {}, type: 3, ratio: 5, second: 9 }], ad: [1] });
    assert.deepEqual(mixedAd.all_kol_strategy.cos_ratio_info[0].ad_requirement, [], 'a fixed strategy never carries the list');
    assert.deepEqual(mixedAd.condition_circle_strategy[0].cos_ratio_info[0].ad_requirement, [1]);
});

test('author-filters: the strategy scene asks type 1 and req_scene 10007, in that order, and says its answer was never captured', async () => {
    const p = makeOrientPlatform();
    const r = closed(await runAt('author-filters', authorFilters, ['--scene', 'strategy'], p));
    assert.equal(r.code, 0, r.err);
    assert.equal(JSON.stringify(p.orient.filterReads[0]), JSON.stringify({ type: '1', req_scene: '10007' }));
    assert.deepEqual(r.json().request, { type: 1, req_scene: 10007 });
    assert.equal(r.json().scene, 'strategy');
    assert.match(r.json().evidence, /request built from the page code \(B\); the answer was never captured/);
    assert.deepEqual(r.json().groups.map((g) => g.name), ['达人等级', '主推类目', '销售额', '粉丝', '粉丝城市']);
    assert.match(authorFilters.help, /strategy \(the circle\s+conditions of the create page's 公开分层佣金 mode — req_scene 10007: the request is the page's code, the answer was never captured\)/);
    const bad = makeOrientPlatform({ filter: { headers: {} } });
    const b = await runAt('author-filters', authorFilters, ['--scene', 'strategy'], bad);
    assert.equal(b.code, 1);
    assert.match(b.err, /SCHEMA_MISMATCH/);
    const other = await runAt('author-filters', authorFilters, ['--scene', 'similar'], makeOrientPlatform());
    assert.equal(other.code, 2);
});

test('help and header: the layered mode is documented — availability, the page rule, what is read, what is not verified', () => {
    const help = strategyCreate.help;
    assert.match(help, /--to <n>\/<m>\s+\(公开分层佣金\) a DOUBLE commission for the default \(其余达人\) strategy/);
    assert.match(help, /--ad-requirement <l> \(a double commission only, optional\)/);
    assert.match(help, /--end <e>\s+\(the layered mode\) "long" only: the page has no end time for 公开分层佣金 \(佣金策略为公开分层佣金时不允许设置结束时间\)/);
    assert.match(help, /\(at most 4 in one create\)/);
    assert.match(help, /carrying the sent conditions\s+\(circle_condition\.condition_circle_info, compared as numbers \/ digit texts and lists in any order; a row that does not carry them leaves the circle at ACCEPTED_UNVERIFIED, "conditions not\s+compared"\)/);
    assert.match(help, /In the shop's low-commission EFFECT period the page refuses a value below the products' highest low_cos_limit and this command\s+refuses it too/);
    assert.doesNotMatch(help, /conditions of a circle are NOT compared/);
    assert.match(help, /"circles": \[ \{ "conditions": \{ "<field_name of the filter>": value \| \[values\] \}, "to": 25 \| "20\/30"/);
    assert.match(help, /The LAYERED mode \(a double default, circles; verified offline only, never run against the platform, real execution not authorized\)/);
    assert.match(help, /READ-ONLY, --to is refused and at least one circle is required/);
    assert.match(help, /Samples of the 样品规则 are never saved here/);
    assert.match(help, /The page adds open_status \(the 可屏蔽达人 scope, default 全部\) to the layered body for a shop whose scope is editable: this command never sends it/);
    assert.match(help, /--to <n>.*this tool's bound/s, 'the old text is still there');
    const source = fs.readFileSync(new URL('../src/commands/buyin/promotion-strategy-create.mjs', import.meta.url), 'utf8');
    assert.match(source, /THE LAYERED PUBLIC CREATE \(公开分层佣金; added 2026-10-20, verified OFFLINE only, never run against the platform, real execution NOT authorized, evidence grade B\)/);
    for (const file of ['promotion-public-layered.mjs', 'promotion-circle-conditions.mjs', 'promotion-layered-common.mjs', 'promotion-layered-run.mjs']) {
        const text = fs.readFileSync(new URL(`../src/commands/buyin/${file}`, import.meta.url), 'utf8');
        assert.match(text, /EVIDENCE GRADE B/, file);
        assert.doesNotMatch(text, /\b(PageTransport|HttpTransport)\b|ctx\.makeTransport|guard\s*:\s*false/, file);
    }
});
