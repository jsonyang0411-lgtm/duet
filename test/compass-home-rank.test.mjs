import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as mod from '../src/commands/compass/home-rank.mjs';
import { CARRIERS, PATH, homeRankOf } from '../src/commands/compass/home-rank.mjs';
import { damaged, fakeTransport, readMatrix, run } from './compass-analysis-harness.mjs';

// 罗盘 首页 店铺排行 (shop_rank). Every number and id is made up; the shape is the one both 2026-09-28 captures of it showed (the home page and the transaction app's business-part
// page: one card item with the five ranks, the overall rank with its change, extra with the two ids the page hands to its 店铺榜 link).

const cmds = { compass: { 'home-rank': mod } };
const go = (argv, fake) => run(['compass', 'home-rank', ...argv], fake, cmds);
const KEYS = ['pay_index_rank', ...CARRIERS.map(([k]) => k)];

const answer = () => ({
    st: 0, msg: '',
    data: {
        module_data: {
            shop_rank: {
                compass_general_multi_index_card_value: {
                    basic_meta: KEYS.map((index_name) => ({ index_name })),
                    data: [{
                        pay_index_rank: { index_value: { last_period_change: { unit: 5, value: 3 }, value: { unit: 5, value: 41 } } },
                        product_card_pay_index_rank: { index_value: { value: { unit: 5, value: 52 } } },
                        live_pay_index_rank: { index_value: { value: { unit: 5, value: 63 } } },
                        video_pay_index_rank: { index_value: { value: { unit: 5, value: 74 } } },
                        artc_video_pay_index_rank: { index_value: { value: { unit: 5, value: 85 } } },
                    }],
                    extra: { rank_cate_id: '20000001', rank_industry_id: '30' },
                    meta: [],
                },
                data_type: 100,
            },
        },
    },
});
const card = (a) => a.data.module_data.shop_rank.compass_general_multi_index_card_value;
const item = (a) => card(a).data[0];
const dropKey = (a, key) => { delete item(a)[key]; card(a).basic_meta = card(a).basic_meta.filter((m) => m.index_name !== key); };

readMatrix({
    command: 'home-rank', mod, path: PATH,
    expectedQuery: () => ({ is_promotion: 'false', use_new_rank: 'true' }),
    expectedHeaders: { 'x-e2e-platform': 'compass', 'Agw-Js-Conv': 'str' },
    answer,
    expectResult: (r) => {
        assert.equal(r.window, undefined, 'the request carries no date: no window is claimed');
        assert.deepEqual([r.rank, r.rankChange, r.unit, r.unitCode], [41, 3, 'count', 5]);
        assert.deepEqual(r.carriers, [
            { carrier: 'product_card_pay_index_rank', label: '商品卡', rank: 52, unit: 'count', unitCode: 5 },
            { carrier: 'live_pay_index_rank', label: '直播', rank: 63, unit: 'count', unitCode: 5 },
            { carrier: 'video_pay_index_rank', label: '短视频', rank: 74, unit: 'count', unitCode: 5 },
            { carrier: 'artc_video_pay_index_rank', label: '图文', rank: 85, unit: 'count', unitCode: 5 },
        ]);
        assert.equal(r.industryId, '30');
        assert.equal(r.categoryIds, '20000001');
    },
    breakers: {
        'module_data missing': (a) => { delete a.data.module_data; },
        'the shop_rank module missing': (a) => { delete a.data.module_data.shop_rank; },
        'the card missing': (a) => { delete a.data.module_data.shop_rank.compass_general_multi_index_card_value; },
        'two card items': (a) => { card(a).data.push(item(a)); },
        'no card item': (a) => { card(a).data = []; },
        'basic_meta missing': (a) => { delete card(a).basic_meta; },
        'basic_meta naming a rank the item lacks': (a) => { delete item(a).video_pay_index_rank; },
        'the item carrying a rank basic_meta does not name': (a) => { card(a).basic_meta.pop(); },
        'the overall rank missing (from both)': (a) => dropKey(a, 'pay_index_rank'),
        'a carrier rank missing (from both)': (a) => dropKey(a, 'live_pay_index_rank'),
        'a rank without index_value': (a) => { delete item(a).live_pay_index_rank.index_value; },
        'a rank without its value cell': (a) => { delete item(a).pay_index_rank.index_value.value; },
        'a rank cell without a unit': (a) => { delete item(a).pay_index_rank.index_value.value.unit; },
        'a rank as text': (a) => { item(a).pay_index_rank.index_value.value.value = '41'; },
        'a negative rank': (a) => { item(a).pay_index_rank.index_value.value.value = -1; },
        'a negative carrier rank': (a) => { item(a).artc_video_pay_index_rank.index_value.value.value = -2; },
        'a fractional rank': (a) => { item(a).live_pay_index_rank.index_value.value.value = 2.5; },
        'a fractional change': (a) => { item(a).pay_index_rank.index_value.last_period_change.value = 1.5; },
        'a change as text': (a) => { item(a).pay_index_rank.index_value.last_period_change.value = '3'; },
        'a change that is a list': (a) => { item(a).pay_index_rank.index_value.last_period_change = []; },
        'extra missing': (a) => { delete card(a).extra; },
        'the industry id a number': (a) => { card(a).extra.rank_industry_id = 30; },
        'the category ids missing': (a) => { delete card(a).extra.rank_cate_id; },
    },
    rawBreak: (a) => { delete a.data.module_data.shop_rank; },
});

test('home-rank: the query keys go out in the captured order and nothing else is asked', async () => {
    const fake = fakeTransport(answer);
    const r = await go([], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([...new URL(fake.sent[0].url).searchParams.keys()], ['is_promotion', 'use_new_rank']);
});

test('home-rank: a rank with unit 6 is null even with a number beside it; a missing or unit-6 change is null; a drop is negative; empty ids are null', async () => {
    const a = answer();
    item(a).pay_index_rank.index_value.value = { unit: 6, value: 0 };
    item(a).video_pay_index_rank.index_value.value = { unit: 6 };
    item(a).pay_index_rank.index_value.last_period_change = { unit: 6, value: 0 };
    card(a).extra.rank_cate_id = '';
    const r = await go([], fakeTransport(() => a));
    assert.equal(r.code, 0, r.err);
    const j = r.json();
    assert.deepEqual([j.rank, j.rankChange, j.unit, j.unitCode], [null, null, 'none', 6]);
    assert.equal(j.carriers[2].rank, null);
    assert.equal(j.categoryIds, null);
    const b = answer();
    item(b).pay_index_rank.index_value.last_period_change.value = -12;
    assert.equal(homeRankOf(b).rankChange, -12, 'moved down');
    const c = answer();
    delete item(c).pay_index_rank.index_value.last_period_change;
    assert.equal(homeRankOf(c).rankChange, null, 'no change cell: not 0');
    const d = answer();
    item(d).live_pay_index_rank.index_value.value.unit = 42;
    assert.deepEqual(homeRankOf(d).carriers[1], { carrier: 'live_pay_index_rank', label: '直播', rank: 63, unit: null, unitCode: 42 }, 'an unknown unit code keeps its code with no name');
});

test('home-rank: unit 6 is no value whatever sits beside it (not checked as a rank or a change); the shop\'s rank 0 is no rank, as the page reads it, while a carrier\'s 0 stays 0', () => {
    const a = answer();
    item(a).pay_index_rank.index_value.value = { unit: 6, value: -1 };
    item(a).product_card_pay_index_rank.index_value.value = { unit: 6, value: 2.5 };
    item(a).pay_index_rank.index_value.last_period_change = { unit: 6, value: 1.5 };
    const j = homeRankOf(a);
    assert.deepEqual([j.rank, j.rankChange, j.unitCode, j.carriers[0].rank], [null, null, 6, null]);
    const u = answer();
    item(u).pay_index_rank.index_value.value = { unit: 6, value: 12 };
    item(u).live_pay_index_rank.index_value.value = { unit: 6, value: 9 };
    item(u).pay_index_rank.index_value.last_period_change = { unit: 6, value: 2 };
    assert.deepEqual([homeRankOf(u).rank, homeRankOf(u).carriers[1].rank, homeRankOf(u).rankChange], [null, null, null], 'a well-formed number beside unit 6 is not a rank or a change either');
    const b = answer();
    item(b).pay_index_rank.index_value.value = { unit: 5, value: 0 };
    item(b).video_pay_index_rank.index_value.value = { unit: 5, value: 0 };
    const k = homeRankOf(b);
    assert.deepEqual([k.rank, k.unit, k.unitCode], [null, 'count', 5], 'the page shows no 「第 N 名」 for a rank of 0 and offers 「查看同行榜单」');
    assert.equal(k.carriers[2].rank, 0, 'the page prints a carrier rank of 0 as 「0名」');
    assert.equal(k.rankChange, 3, 'the change is passed on as sent');
    const c = answer();
    item(c).pay_index_rank.index_value.value = { unit: 5, value: 1 };
    assert.equal(homeRankOf(c).rank, 1, 'rank 1 is the top, not no rank');
});

test('home-rank: help names the request, the 7-day figure, the page\'s hover text, the 大促 mode it does not offer and what was not verified', () => {
    assert.match(mod.help, /shop_rank\?is_promotion=false&use_new_rank=true/);
    assert.match(mod.help, /7日店铺排行/);
    assert.match(mod.help, /大促/);
    assert.match(mod.help, /The shop's rank 0 is null as well/);
    assert.match(mod.help, /Not verified: .*HTTP form/);
    const broken = damaged(answer(), (a) => { delete item(a).pay_index_rank; card(a).basic_meta.shift(); });
    assert.throws(() => homeRankOf(broken), /SCHEMA_MISMATCH/);
});
