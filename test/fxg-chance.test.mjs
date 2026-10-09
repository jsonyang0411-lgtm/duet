import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as chanceRank from '../src/commands/fxg/chance-rank.mjs';
import * as chanceUserSelect from '../src/commands/fxg/chance-user-select.mjs';
import * as chancePeerGoods from '../src/commands/fxg/chance-peer-goods.mjs';
import * as chanceCards from '../src/commands/fxg/chance-cards.mjs';
import * as chanceStatistics from '../src/commands/fxg/chance-statistics.mjs';
import { SITES } from '../src/sites.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';

// Every value below is made up: ids, names, amounts and counts are invented and mean nothing.

const COMMANDS = {
    fxg: {
        'chance-rank': chanceRank, 'chance-user-select': chanceUserSelect, 'chance-peer-goods': chancePeerGoods,
        'chance-cards': chanceCards, 'chance-statistics': chanceStatistics,
    },
};

/**
 * A page-transport stand-in: answers from a handler (with the HTTP status given) and records what was asked; `made` counts
 * the transports created and `closed` the ones closed, so a leaked transport or a usage error that got as far as making one
 * is visible.
 */
function fakeTransport(handler, { status = 200 } = {}) {
    const sent = [];
    const fake = {
        sent,
        made: 0,
        closed: 0,
        make: () => {
            fake.made += 1;
            return {
                async request(req) {
                    sent.push(req);
                    const out = handler(req, sent.length);
                    const text = typeof out === 'string' ? out : JSON.stringify(out);
                    return { sent: true, status, text, responseURL: req.url, signing: {} };
                },
                close() { fake.closed += 1; },
            };
        },
    };
    return fake;
}

async function run(argv, fake) {
    const out = [];
    const err = [];
    const code = await main(argv, {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: fake?.make, commands: COMMANDS,
    });
    // Whatever the run did — a result, a platform error, a changed answer, a wall, a usage error — no transport is left open.
    if (fake) assert.equal(fake.closed, fake.made, `${argv.join(' ')}: every transport that was made was closed`);
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}

const neverSent = () => fakeTransport(() => { throw new Error('must not send'); });

/** A usage error stops before anything else happens: nothing sent, and no transport made (so none opened, none left open). */
function assertUntouched(fake, label) {
    assert.equal(fake.sent.length, 0, `${label}: nothing was sent`);
    assert.equal(fake.made, 0, `${label}: no transport was made (usage errors come before makeTransport)`);
    assert.equal(fake.closed, 0, `${label}: and none was closed`);
}
const bodyOf = (req) => JSON.parse(req.body);
const pathOf = (req) => new URL(req.url).pathname;

// ---------------------------------------------------------------------------------------------------------------------
// fxg chance-rank

// 2026-09-21 00:00:00 UTC is 08:00:00 Beijing time, like the window the page's answer carried; the window is 7 days.
const BEGIN_MS = Date.UTC(2026, 8, 21);
const END_MS = BEGIN_MS + 7 * 86400e3;

const clueItem = (id, over = {}) => ({
    clue_detail: {
        clue_id: id, name: `测试线索${id}`, clue_channel: 'industry_selected', clue_status: 1,
        first_cid: 1000000001, first_name: '测试一级', second_cid: 1000000002, second_name: '测试二级', third_cid: 1000000003, third_name: '测试三级',
        category_path: ['测试一级', '测试二级', '测试三级'], brand_id: 0, brand_name: '', brand_name_en: '',
        price_min: 0, price_max: 5000, gmv: 0, order_num: 0, product_pic_url: 'https://img.example.invalid/a.png',
        urgent_recruitment_tag: false,
        clue_label_list: [{ label_id: 11, label_name: '测试标签', label_priority: 2, clue_label_category_info: { category_name: '测试标签类', level: 2 }, rank_level: 0, is_top_level: false, is_explosive: false }],
        profit_info_list: [{ profit_id: 21, profit_name: '测试权益', profit_active_status: 0 }],
    },
    clue_indicator: { search_heat: null, pay_amount_ind: null },
    clue_indicator_v2: {
        demand_heat: 120.5, demand_heat_hb: 0.25, demand_supply_rate: 1.2, demand_supply_rate_hb: -0.1, pay_amount: 3456.5, pay_amount_hb: 0,
        online_prod_cnt: 100, online_prod_cnt_hb: 0.5, online_shop_cnt: 40, online_shop_cnt_hb: -0.05, pay_order_cnt: 0, pay_order_cnt_hb: 0,
        pay_amount_range: '¥3000-¥4000', online_prod_cnt_range: '50-150', online_shop_cnt_range: '30-50', demand_heat_range: '100-200', pay_order_cnt_range: '小于10',
        search_pv_cnt: 5000, search_pv_cnt_hb: 0.3, search_pv_cnt_range: '4000-6000',
    },
    related_prods: [{ prod_id: '1000000000000000001', prod_name: '测试商品A', prod_image: 'https://img.example.invalid/p.png', prod_saled: 3, prod_price: 0, prod_qr_code: '' }],
    related_words: null,
    clue_distribute_info: { has_auth: true, un_distribute_reason: '', code: 0 },
    auto_submit_task: { auto_submit_task_id: 0, begin_time: 0, end_time: 0, status: 0, submit_prod_num: 0 },
    goods_supply_platform_list: [1],
    query_id: `q-${id}`,
    clue_collect_info: { collect_status: 2, collect_tips: '' },
    ...over,
});

const rankAnswer = (items, { total = items.length, name = '测试榜', period = { begin_time: BEGIN_MS, end_time: END_MS } } = {}) => ({
    code: 0, message: '', data: { rank_name: name, clue_rank_items: items, total, time_period: period },
});

const RANK = ['fxg', 'chance-rank', '--first-cid', '1000000001', '--second-cid', '1000000002'];

test('chance-rank sends the page request (POST JSON, page.current from 1, rank_type 4, recently_day_type 2, no _lid) and projects the rows', async () => {
    const fake = fakeTransport(() => rankAnswer([clueItem(7000001), clueItem(7000002, { clue_indicator_v2: null, related_prods: null }), clueItem(7000003)], { total: 3 }));
    const r = await run(RANK, fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    const req = fake.sent[0];
    assert.equal(req.method, 'POST');
    assert.equal(pathOf(req), '/api/commop/business_chance_center/clue/rank');
    assert.equal(new URL(req.url).search, '', 'the page sends no content in the query; a_bogus / verifyFp / fp come from the page SDK');
    assert.deepEqual(req.headers.filter(([k]) => k.toLowerCase() === 'agw-js-conv'), [['Agw-Js-Conv', 'str']], 'the page\'s own header for the data requests');
    assert.deepEqual(bodyOf(req), {
        rank_type: 4, recently_day_type: 2, category_path: { first_cid: 1000000001, second_cid: 1000000002 }, page: { current: 1, page_size: 10 },
    });
    const res = r.json();
    assert.equal(res.command, 'chance-rank');
    assert.deepEqual(res.request, { rankType: 4, recentlyDayType: 2, firstCid: 1000000001, secondCid: 1000000002 });
    assert.equal(res.rankName, '测试榜');
    assert.deepEqual(res.window, { begin: '2026-09-21 08:00:00', end: '2026-09-28 08:00:00' });
    assert.equal(res.total, 3);
    assert.equal(res.returned, 3);
    assert.equal(res.complete, true);
    assert.equal(res.pages, 1);
    assert.deepEqual(res.rows.map((x) => x.clueId), [7000001, 7000002, 7000003]);
    const row = res.rows[0];
    assert.equal(row.name, '测试线索7000001');
    assert.equal(row.channel, 'industry_selected');
    assert.deepEqual(row.category, {
        firstCid: 1000000001, firstName: '测试一级', secondCid: 1000000002, secondName: '测试二级', thirdCid: 1000000003, thirdName: '测试三级',
        path: ['测试一级', '测试二级', '测试三级'],
    });
    assert.deepEqual(row.brand, { id: 0, name: '', nameEn: '' });
    assert.equal(row.priceMin, 0, 'a real zero stays 0');
    assert.equal(row.priceMax, 5000);
    assert.equal(row.gmv, 0);
    assert.deepEqual(row.labels, [{ id: 11, name: '测试标签', priority: 2, category: '测试标签类', rankLevel: 0, isTopLevel: false, isExplosive: false }]);
    assert.deepEqual(row.profits, [{ id: 21, name: '测试权益', activeStatus: 0 }]);
    assert.equal(row.indicators.payAmount, 3456.5);
    assert.equal(row.indicators.payAmountHb, 0);
    assert.equal(row.indicators.demandSupplyRate, 1.2);
    assert.equal(row.indicators.searchPvCnt, 5000);
    assert.deepEqual(row.indicators.ranges, {
        payAmount: '¥3000-¥4000', onlineProdCnt: '50-150', onlineShopCnt: '30-50', demandHeat: '100-200', payOrderCnt: '小于10', searchPvCnt: '4000-6000',
    });
    assert.deepEqual(row.relatedProducts, [{ productId: '1000000000000000001', name: '测试商品A', image: 'https://img.example.invalid/p.png', sold: 3, price: 0 }]);
    assert.deepEqual(row.collect, { status: 2, tips: '' });
    assert.deepEqual(row.distribute, { hasAuth: true, reason: '', code: 0 });
    assert.deepEqual(row.autoSubmitTask, { taskId: 0, status: 0, submitProdNum: 0, beginTime: 0, endTime: 0 });
    assert.deepEqual(row.supplyPlatforms, [1]);
    assert.equal(row.queryId, 'q-7000001');
    // What the answer did not carry is null, not an empty value.
    assert.equal(res.rows[1].indicators, null);
    assert.equal(res.rows[1].relatedProducts, null);
    assert.doesNotMatch(r.out, /clue_indicator|prod_qr_code/, 'the legacy block and the QR payload are not in the projection');
});

test('chance-rank: a legitimate empty ranking passes the shape check; a window the answer lacks is null', async () => {
    const r = await run(RANK, fakeTransport(() => ({ code: 0, message: '', data: { clue_rank_items: [], total: 0 } })));
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual(res.rows, []);
    assert.equal(res.total, 0);
    assert.equal(res.returned, 0);
    assert.equal(res.complete, true);
    assert.equal(res.window, null);
    assert.equal(res.rankName, null);
});

test('chance-rank: a changed answer is SCHEMA_MISMATCH (exit 1), never "no clues"', async () => {
    const bad = {
        'no data': { code: 0, message: '' },
        'data is a list': { code: 0, message: '', data: [] },
        'list missing': { code: 0, message: '', data: { total: 5 } },
        'list null': { code: 0, message: '', data: { clue_rank_items: null, total: 5 } },
        'list is an object': { code: 0, message: '', data: { clue_rank_items: {}, total: 5 } },
        'row without clue_detail': { code: 0, message: '', data: { clue_rank_items: [{ query_id: 'x' }], total: 1 } },
        'clue_detail without an id': { code: 0, message: '', data: { clue_rank_items: [{ clue_detail: { name: 'x' } }], total: 1 } },
        'clue_detail is a list': { code: 0, message: '', data: { clue_rank_items: [{ clue_detail: [] }], total: 1 } },
        'total missing': { code: 0, message: '', data: { clue_rank_items: [clueItem(1)] } },
        'total not a count': { code: 0, message: '', data: { clue_rank_items: [clueItem(1)], total: 'many' } },
        'total negative': { code: 0, message: '', data: { clue_rank_items: [clueItem(1)], total: -1 } },
    };
    for (const [label, answer] of Object.entries(bad)) {
        const fake = fakeTransport(() => answer);
        const r = await run(RANK, fake);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.equal(r.out, '', `${label}: nothing is printed as a result`);
        assert.equal(fake.sent.length, 1, `${label}: no retry`);
    }
    for (const body of ['', '<html>x</html>']) {
        const r = await run(RANK, fakeTransport(() => body));
        assert.equal(r.code, 1);
        assert.match(r.err, /\[SCHEMA_MISMATCH\].*not JSON/);
    }
});

/** A clue whose nested list `field` is replaced ("clue_label_list" and "profit_info_list" live in clue_detail, "related_prods" beside it). */
const withNested = (id, field, value) => (field === 'related_prods'
    ? clueItem(id, { related_prods: value })
    : clueItem(id, { clue_detail: { ...clueItem(id).clue_detail, [field]: value } }));

test('chance-rank: an element of a nested list that is not an object is SCHEMA_MISMATCH on the page it arrives on — never a crash, never a row of nulls', async () => {
    for (const field of ['clue_label_list', 'profit_info_list', 'related_prods']) {
        for (const element of [null, 1, 'x', true, [], [{}]]) {
            const label = `${field} [${JSON.stringify(element)}]`;
            const answer = rankAnswer([withNested(7000001, field, [element])]);
            const fake = fakeTransport(() => answer);
            const r = await run(RANK, fake);
            assert.equal(r.code, 1, label);
            assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
            assert.match(r.err, new RegExp(`element 0 of "${field}" is not an object`), label);
            assert.doesNotMatch(r.err, /INTERNAL|TypeError/, `${label}: a typed error, not a crash`);
            assert.equal(r.out, '', `${label}: nothing is printed as a result`);
            assert.equal(fake.sent.length, 1, `${label}: no retry`);
            // --raw returns the platform's rows as they are, so it does not look inside them.
            const raw = await run([...RANK, '--raw'], fakeTransport(() => answer));
            assert.equal(raw.code, 0, `${label} (--raw): ${raw.err}`);
            assert.deepEqual(raw.json().rows, answer.data.clue_rank_items, label);
        }
    }
    // The read stops on the page that had the element: later pages are not requested.
    const later = (n) => rankAnswer([n === 1 ? withNested(7100001, 'clue_label_list', [null]) : clueItem(7100002)], { total: 40 });
    const fake = fakeTransport((req) => later(bodyOf(req).page.current));
    const stopped = await run([...RANK, '--max-pages', '4'], fake);
    assert.equal(stopped.code, 1);
    assert.match(stopped.err, /\[SCHEMA_MISMATCH\].*page 1, row 0/);
    assert.equal(fake.sent.length, 1, 'page 2 was never requested');
    // And on a later page, the message names that page and the row.
    const second = fakeTransport((req) => (bodyOf(req).page.current === 1
        ? rankAnswer([clueItem(7200001), clueItem(7200002)], { total: 4 })
        : rankAnswer([clueItem(7200003), withNested(7200004, 'related_prods', ['x'])], { total: 4 })));
    const late = await run([...RANK, '--page-size', '2'], second);
    assert.equal(late.code, 1);
    assert.match(late.err, /\[SCHEMA_MISMATCH\].*page 2, row 1: element 0 of "related_prods" is not an object/);
    assert.equal(second.sent.length, 2);
    // An element that is an object is a label / profit / product like any other, even when it carries nothing the projection knows.
    const bare = await run(RANK, fakeTransport(() => rankAnswer([
        clueItem(7300001, { clue_detail: { ...clueItem(7300001).clue_detail, clue_label_list: [{}], profit_info_list: [] }, related_prods: [{ unknown_field: 1 }] }),
    ])));
    assert.equal(bare.code, 0, bare.err);
    assert.deepEqual(bare.json().rows[0].labels, [{ id: null, name: null, priority: null, category: null, rankLevel: null, isTopLevel: null, isExplosive: null }]);
    assert.deepEqual(bare.json().rows[0].profits, []);
    assert.deepEqual(bare.json().rows[0].relatedProducts, [{ productId: null, name: null, image: null, sold: null, price: null }]);
    // A list the row does not carry is unknown (null), not empty and not an error: that is what the platform's absence looks like here.
    const absent = clueItem(7300002, { related_prods: undefined });
    delete absent.clue_detail.clue_label_list;
    const none = await run(RANK, fakeTransport(() => rankAnswer([absent])));
    assert.equal(none.code, 0, none.err);
    assert.equal(none.json().rows[0].labels, null);
    assert.equal(none.json().rows[0].relatedProducts, null);
});

test('chance-rank: a block of a type the capture never showed is SCHEMA_MISMATCH; an absent one is null (indicators, window)', async () => {
    // clue_indicator_v2 is an object in every captured row. Absent or null stays null (the block is not there); another type is a changed answer.
    for (const v2 of ['x', 5, true, [], [{}]]) {
        const label = `clue_indicator_v2 ${JSON.stringify(v2)}`;
        const answer = rankAnswer([clueItem(7000001), clueItem(7000002, { clue_indicator_v2: v2 })]);
        const fake = fakeTransport(() => answer);
        const r = await run(RANK, fake);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\].*row 1.*"clue_indicator_v2" is neither an object nor null/, label);
        assert.equal(r.out, '', label);
        assert.equal(fake.sent.length, 1, label);
        const raw = await run([...RANK, '--raw'], fakeTransport(() => answer));
        assert.equal(raw.code, 0, `${label} (--raw): the platform's rows as sent`);
    }
    const bare = clueItem(7000003);
    delete bare.clue_indicator_v2;
    const absent = await run(RANK, fakeTransport(() => rankAnswer([clueItem(7000001, { clue_indicator_v2: null }), bare])));
    assert.equal(absent.code, 0, absent.err);
    assert.deepEqual(absent.json().rows.map((x) => x.indicators), [null, null]);
    // time_period is { begin_time, end_time } in milliseconds. Absent, null or empty is "no window" (null); a present one has to be both numbers.
    for (const period of [undefined, null, {}, { begin_time: null, end_time: null }]) {
        const answer = rankAnswer([clueItem(7000001)], { period });
        if (period === undefined) delete answer.data.time_period;
        const r = await run(RANK, fakeTransport(() => answer));
        assert.equal(r.code, 0, `time_period ${JSON.stringify(period)}: ${r.err}`);
        assert.equal(r.json().window, null, `time_period ${JSON.stringify(period)}`);
    }
    const good = await run(RANK, fakeTransport(() => rankAnswer([clueItem(7000001)], { period: { begin_time: 0, end_time: 0 } })));
    assert.equal(good.code, 0, 'zeros are numbers: the platform\'s own "no time" is passed on as it is');
    assert.deepEqual(good.json().window, { begin: null, end: null });
    for (const period of ['x', 5, true, [], [1], { begin_time: '1', end_time: '2' }, { begin_time: BEGIN_MS }, { end_time: END_MS }, { begin_time: null, end_time: END_MS }, { begin_time: BEGIN_MS, end_time: 'x' }]) {
        const label = `time_period ${JSON.stringify(period)}`;
        for (const extra of [[], ['--raw']]) {
            const fake = fakeTransport(() => rankAnswer([clueItem(7000001)], { period }));
            const r = await run([...RANK, ...extra], fake);
            assert.equal(r.code, 1, `${label} ${extra.join(' ')}`);
            assert.match(r.err, /\[SCHEMA_MISMATCH\].*"time_period"/, label);
            assert.equal(r.out, '', label);
            assert.equal(fake.sent.length, 1, label);
        }
    }
});

test('chance-rank: a platform business error passes through with its code and words; a login answer is exit 77', async () => {
    const refused = await run(RANK, fakeTransport(() => ({ code: 500, message: '测试系统繁忙' })));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /\[PLATFORM_ERROR\].*code 500 — 测试系统繁忙/);
    const login = await run(RANK, fakeTransport(() => ({ code: 10008, message: '登录信息已失效，请重新登录~' })));
    assert.equal(login.code, 77);
    assert.match(login.err, /\[SESSION_EXPIRED\]/);
});

test('chance-rank pages: several pages counted from 1 at the page size 10, a short last page, --limit, --max-pages, a repeated first row', async () => {
    const rows = (from, n) => Array.from({ length: n }, (_, i) => clueItem(7100000 + from + i));
    const pageOf = (req) => bodyOf(req).page.current;
    const three = fakeTransport((req) => rankAnswer(pageOf(req) === 1 ? rows(0, 10) : pageOf(req) === 2 ? rows(10, 10) : rows(20, 3), { total: 23 }));
    const all = await run([...RANK, '--max-pages', '9'], three);
    assert.equal(all.code, 0, all.err);
    assert.deepEqual(three.sent.map((q) => bodyOf(q).page), [{ current: 1, page_size: 10 }, { current: 2, page_size: 10 }, { current: 3, page_size: 10 }]);
    assert.equal(all.json().returned, 23);
    assert.equal(all.json().complete, true);
    assert.equal(all.json().pages, 3);

    // Without --limit or --max-pages a run stops after 5 requests and says it is not complete.
    const many = fakeTransport((req) => rankAnswer(rows(pageOf(req) * 10, 10), { total: 200 }));
    const capped = await run(RANK, many);
    assert.equal(capped.code, 0, capped.err);
    assert.equal(many.sent.length, 5);
    assert.equal(capped.json().returned, 50);
    assert.equal(capped.json().complete, false);
    assert.equal(capped.json().total, 200);

    // --limit stops early, and an explicit --limit is not held back by the default of 5 requests.
    const limited = fakeTransport((req) => rankAnswer(rows(pageOf(req) * 10, 10), { total: 200 }));
    const lim = await run([...RANK, '--limit', '15'], limited);
    assert.equal(lim.code, 0, lim.err);
    assert.equal(limited.sent.length, 2);
    assert.equal(lim.json().returned, 15);
    assert.equal(lim.json().complete, false);
    const wide = fakeTransport((req) => rankAnswer(rows(pageOf(req) * 10, 10), { total: 200 }));
    const big = await run([...RANK, '--limit', '80'], wide);
    assert.equal(big.code, 0, big.err);
    assert.equal(wide.sent.length, 8, 'the default of 5 requests does not cut an explicit --limit short');
    assert.equal(big.json().returned, 80);

    const two = fakeTransport((req) => rankAnswer(rows(pageOf(req) * 10, 10), { total: 200 }));
    const capTwo = await run([...RANK, '--max-pages', '2'], two);
    assert.equal(two.sent.length, 2);
    assert.equal(capTwo.json().complete, false);

    // A platform that ignores the page number answers page one again: refused, not read twice.
    const stuck = fakeTransport(() => rankAnswer(rows(0, 10), { total: 30 }));
    const dup = await run(RANK, stuck);
    assert.equal(dup.code, 1);
    assert.match(dup.err, /\[SCHEMA_MISMATCH\].*same first row/);
    assert.equal(stuck.sent.length, 2);
    assert.equal(dup.out, '');
    // The same clue id on two different pages: the listing shifted while it was read, so the result is not complete.
    const shifted = fakeTransport((req) => rankAnswer(pageOf(req) === 1 ? rows(0, 10) : [...rows(9, 1), ...rows(50, 9)], { total: 19 }));
    const sh = await run(RANK, shifted);
    assert.equal(sh.code, 0, sh.err);
    assert.equal(sh.json().complete, false);
    assert.deepEqual(sh.json().duplicateIds, ['7100009']);
});

test('chance-rank: usage errors come before any request', async () => {
    const cases = [
        [['fxg', 'chance-rank'], /--first-cid is required/],
        [['fxg', 'chance-rank', '--first-cid', '1000000001'], /--second-cid is required/],
        [['fxg', 'chance-rank', '--first-cid', 'abc', '--second-cid', '1'], /--first-cid must be a positive whole number/],
        [['fxg', 'chance-rank', '--first-cid', '0', '--second-cid', '1'], /--first-cid must be a positive whole number/],
        [['fxg', 'chance-rank', '--first-cid', '1', '--second-cid', '1234567890123456'], /--second-cid must be a positive whole number of at most 15 digits/],
        [[...RANK, '--page-size', '11'], /--page-size must be at most 10/],
        [[...RANK, '--limit', '0'], /--limit must be a positive integer/],
        [[...RANK, '--max-pages', 'x'], /--max-pages must be a positive integer/],
        [[...RANK, '--rank-type', '3'], /unknown option --rank-type/],
        [[...RANK, '--transport', 'ftp'], /--transport must be one of/],
        [[...RANK, '--session-file', '/x/s.json'], /--session-file applies to --transport http only/],
    ];
    for (const [argv, message] of cases) {
        const fake = neverSent();
        const r = await run(argv, fake);
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, message, argv.join(' '));
        assertUntouched(fake, argv.join(' '));
    }
});

test('chance-rank --raw keeps the platform\'s whole rows (legacy block, QR payload) and still reports the window', async () => {
    const answer = rankAnswer([clueItem(7000001)]);
    const r = await run([...RANK, '--raw'], fakeTransport(() => answer));
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual(res.rows, [answer.data.clue_rank_items[0]]);
    assert.equal(res.rows[0].clue_indicator.search_heat, null);
    assert.equal(res.rankName, '测试榜');
    assert.deepEqual(res.window, { begin: '2026-09-21 08:00:00', end: '2026-09-28 08:00:00' });
    assert.equal(res.rows[0].clueId, undefined);
});

// ---------------------------------------------------------------------------------------------------------------------
// fxg chance-user-select

// product_id is a JSON number above 2^53 in the real answer (precision lost at parse time); product_id_str is exact.
const pick = (id, over = {}) => ({
    product_id: 1000000000000000000 + Number(id), product_id_str: `10000000000000${String(id).padStart(5, '0')}`,
    product_name: `测试商品${id}`, product_pic: 'https://img.example.invalid/u.png', product_tag: '',
    traded_amount: '¥1万-¥2万', traded_user_cnt: '大于10', ord_price_avg: '¥100-¥200', item_unit_price: '¥50-¥80', pay_ord_cnt: '大于20',
    qr_code: 'data:image/png;base64,AAAA', has_cate_qualification: true, ...over,
});
const pickAnswer = (rows, total = rows.length) => ({ code: 0, message: '', data: { top_products: rows, total } });
const USER_SELECT = ['fxg', 'chance-user-select', '--first-cid', '1000000001'];

test('chance-user-select sends the page request (one category id for common_req.first_cid and cate_id, level 1) and uses the exact string id', async () => {
    const fake = fakeTransport(() => pickAnswer([pick(1), pick(2, { product_tag: '测试标签', has_cate_qualification: false })], 2));
    const r = await run(USER_SELECT, fake);
    assert.equal(r.code, 0, r.err);
    const req = fake.sent[0];
    assert.equal(req.method, 'POST');
    assert.equal(pathOf(req), '/api/commop/business_chance_center/user_select/top_product');
    assert.equal(new URL(req.url).search, '');
    assert.deepEqual(bodyOf(req), {
        common_req: { first_cid: 1000000001, day_type: 2, peer_shop_ids: [], scene: 'pc' },
        cate_id: 1000000001, cate_level: 1, select_type: 3, sort_type: 1, req_source: 2, page: 1, page_size: 7,
    });
    const res = r.json();
    assert.deepEqual(res.request, { firstCid: 1000000001, cateLevel: 1, dayType: 2, selectType: 3, sortType: 1, reqSource: 2 });
    assert.equal(res.total, 2);
    assert.equal(res.complete, true);
    assert.deepEqual(res.rows[0], {
        productId: '1000000000000000001', name: '测试商品1', image: 'https://img.example.invalid/u.png', tag: '',
        tradedAmount: '¥1万-¥2万', tradedUserCnt: '大于10', ordPriceAvg: '¥100-¥200', itemUnitPrice: '¥50-¥80', payOrdCnt: '大于20',
        hasCateQualification: true,
    });
    assert.equal(res.rows[1].tag, '测试标签');
    assert.equal(res.rows[1].hasCateQualification, false);
    assert.doesNotMatch(r.out, /qr_code|data:image/, 'the QR payload is not in the projection');
    assert.equal(typeof res.rows[0].productId, 'string', 'the id stays a string: the numeric product_id lost its low digits');
});

test('chance-user-select: an empty list is legitimate; a changed answer is SCHEMA_MISMATCH (also when only the inexact numeric id is there)', async () => {
    const empty = await run(USER_SELECT, fakeTransport(() => pickAnswer([], 0)));
    assert.equal(empty.code, 0, empty.err);
    assert.deepEqual(empty.json().rows, []);
    assert.equal(empty.json().total, 0);
    const bad = {
        'no data': { code: 0, message: '' },
        'list missing': { code: 0, message: '', data: { total: 3 } },
        'list null': { code: 0, message: '', data: { top_products: null, total: 3 } },
        'list is an object': { code: 0, message: '', data: { top_products: { a: 1 }, total: 3 } },
        'row without product_id_str': { code: 0, message: '', data: { top_products: [pick(1), { product_id: 5, product_name: 'x' }], total: 2 } },
        'row is not an object': { code: 0, message: '', data: { top_products: [null], total: 1 } },
        'total missing': { code: 0, message: '', data: { top_products: [pick(1)] } },
        'total not a count': { code: 0, message: '', data: { top_products: [pick(1)], total: 1.5 } },
    };
    for (const [label, answer] of Object.entries(bad)) {
        const fake = fakeTransport(() => answer);
        const r = await run(USER_SELECT, fake);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.equal(r.out, '', label);
        assert.equal(fake.sent.length, 1, `${label}: no retry`);
    }
});

test('chance-user-select: platform errors keep their code and words; a login answer is 77; pages of 7 from 1, --limit, --max-pages, repeated first row', async () => {
    assert.match((await run(USER_SELECT, fakeTransport(() => ({ code: 4001, message: '测试参数错误' })))).err, /\[PLATFORM_ERROR\].*code 4001 — 测试参数错误/);
    assert.equal((await run(USER_SELECT, fakeTransport(() => ({ code: 10008, message: '登录信息已失效，请重新登录~' })))).code, 77);

    const rows = (from, n) => Array.from({ length: n }, (_, i) => pick(from + i));
    const pageOf = (req) => bodyOf(req).page;
    const fake = fakeTransport((req) => pickAnswer(pageOf(req) === 1 ? rows(1, 7) : pageOf(req) === 2 ? rows(8, 7) : rows(15, 2), 16));
    const all = await run([...USER_SELECT, '--max-pages', '6'], fake);
    assert.equal(all.code, 0, all.err);
    assert.deepEqual(fake.sent.map((q) => [bodyOf(q).page, bodyOf(q).page_size]), [[1, 7], [2, 7], [3, 7]]);
    assert.equal(all.json().returned, 16);
    assert.equal(all.json().complete, true);

    const many = fakeTransport((req) => pickAnswer(rows(pageOf(req) * 10, 7), 300));
    const capped = await run(USER_SELECT, many);
    assert.equal(many.sent.length, 5, 'stops after 5 requests without --limit or --max-pages');
    assert.equal(capped.json().complete, false);
    const lim = await run([...USER_SELECT, '--limit', '10'], fakeTransport((req) => pickAnswer(rows(pageOf(req) * 10, 7), 300)));
    assert.equal(lim.json().returned, 10);
    assert.equal(lim.json().pages, 2);
    assert.equal(lim.json().complete, false);
    const one = fakeTransport((req) => pickAnswer(rows(pageOf(req) * 10, 7), 300));
    await run([...USER_SELECT, '--max-pages', '1'], one);
    assert.equal(one.sent.length, 1);

    const stuck = fakeTransport(() => pickAnswer(rows(1, 7), 20));
    const dup = await run(USER_SELECT, stuck);
    assert.equal(dup.code, 1);
    assert.match(dup.err, /\[SCHEMA_MISMATCH\].*same first row/);
});

test('chance-user-select: usage errors come before any request; --raw keeps the QR payload and the numeric product_id', async () => {
    for (const [argv, message] of [
        [['fxg', 'chance-user-select'], /--first-cid is required/],
        [[...USER_SELECT, '--page-size', '8'], /--page-size must be at most 7/],
        [['fxg', 'chance-user-select', '--first-cid', '1.5'], /--first-cid must be a positive whole number/],
        [[...USER_SELECT, '--second-cid', '5'], /unknown option --second-cid/],
        [[...USER_SELECT, '--limit', '-1'], /--limit must be a positive integer/],
    ]) {
        const fake = neverSent();
        const r = await run(argv, fake);
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, message);
        assertUntouched(fake, argv.join(' '));
    }
    const answer = pickAnswer([pick(1)]);
    const raw = await run([...USER_SELECT, '--raw'], fakeTransport(() => answer));
    assert.equal(raw.code, 0, raw.err);
    assert.deepEqual(raw.json().rows, answer.data.top_products);
    assert.equal(raw.json().rows[0].qr_code, 'data:image/png;base64,AAAA');
});

// ---------------------------------------------------------------------------------------------------------------------
// fxg chance-peer-goods

const goods = (id, over = {}) => ({
    product_id: `10000000000000${String(id).padStart(5, '0')}`, product_name: `测试同行商品${id}`, product_pic: 'https://img.example.invalid/g.png',
    price_range: '¥100 - ¥200', pay_amount: '¥1000-¥2000', pay_amount_growth_rate: '-10%--5%', impressions_people_num: '1000-2000',
    qr_code: 'data:image/png;base64,BBBB', ...over,
});
// This endpoint answers success as code 200 (captured 2026-09-28), not 0.
const peerAnswer = (list, over = {}) => ({ code: 200, message: '', data: { peer_shop_top_sale_goods_info_list: list }, ...over });
const PEER = ['fxg', 'chance-peer-goods', '--shop-id', '100000001', '--industry-id', '9', '--first-cid', '1000000001', '--second-cid', '1000000002'];

test('chance-peer-goods sends the page request (shop_id a string, third_cid null, fixed time_cycle / content_type / show_type) and accepts the answer\'s code 200', async () => {
    const fake = fakeTransport(() => peerAnswer([goods(1), goods(2)]));
    const r = await run(PEER, fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    const req = fake.sent[0];
    assert.equal(req.method, 'POST');
    assert.equal(pathOnly(req), '/api/commop/business_chance_center/peer_shop_top_sale_goods_info');
    assert.equal(new URL(req.url).search, '');
    const body = bodyOf(req);
    assert.deepEqual(body, {
        shop_id: '100000001', time_cycle: 2, content_type: 1, show_type: 1, industry_id: 9, first_cid: 1000000001, second_cid: 1000000002, third_cid: null,
    });
    assert.equal(typeof body.shop_id, 'string', 'the page sends the shop id as a string');
    assert.equal(body.third_cid, null);
    const res = r.json();
    assert.deepEqual(res.request, {
        shopId: '100000001', industryId: 9, firstCid: 1000000001, secondCid: 1000000002, thirdCid: null, timeCycle: 2, contentType: 1, showType: 1,
    });
    assert.equal(res.total, null, 'the endpoint reports no total');
    assert.equal(res.complete, null, 'and no completeness: unknown is not true');
    assert.equal(res.returned, 2);
    assert.deepEqual(res.rows[0], {
        productId: '1000000000000000001', name: '测试同行商品1', image: 'https://img.example.invalid/g.png', priceRange: '¥100 - ¥200',
        payAmount: '¥1000-¥2000', payAmountGrowthRate: '-10%--5%', impressionsPeopleNum: '1000-2000',
    });
    assert.doesNotMatch(r.out, /qr_code|data:image/);
    // An optional third level is sent as a number.
    const third = fakeTransport(() => peerAnswer([goods(1)]));
    await run([...PEER, '--third-cid', '1000000003'], third);
    assert.equal(bodyOf(third.sent[0]).third_cid, 1000000003);
});

function pathOnly(req) { return new URL(req.url).pathname; }

test('chance-peer-goods: the success code 200 is accepted with an empty message or the platform\'s success word; any other words, and any other code, pass through as the platform\'s', async () => {
    const words = await run(PEER, fakeTransport(() => peerAnswer([goods(1)], { message: '测试提示' })));
    assert.equal(words.code, 1);
    assert.match(words.err, /\[PLATFORM_ERROR\].*code 200 — 测试提示/);
    // The sibling rank_card answers a plain success as { code: 0, message: 'success' }: that word is not "words".
    const okWord = await run(PEER, fakeTransport(() => peerAnswer([goods(1)], { message: 'success' })));
    assert.equal(okWord.code, 0, okWord.err);
    assert.deepEqual(okWord.json().rows.map((x) => x.productId), ['1000000000000000001']);
    const okRaw = await run([...PEER, '--raw'], fakeTransport(() => peerAnswer([goods(1)], { message: 'success' })));
    assert.equal(okRaw.code, 0, okRaw.err);
    assert.equal(okRaw.json().rows.length, 1);
    // Anything else in the message is the platform's word and fails with it — in `message` or, as the other services write it, in `msg`.
    for (const [label, over, said] of [
        ['a Chinese word', { message: '成功' }, /code 200 — 成功/],
        ['another casing', { message: 'SUCCESS' }, /code 200 — SUCCESS/],
        ['words in msg beside an empty message', { msg: '测试失败' }, /code 200 — 测试失败/],
        ['words in msg beside the success word', { message: 'success', msg: '测试失败' }, /code 200 — 测试失败/],
    ]) {
        const fake = fakeTransport(() => peerAnswer([goods(1)], over));
        const r = await run(PEER, fake);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[PLATFORM_ERROR\]/, label);
        assert.match(r.err, said, label);
        assert.equal(r.out, '', label);
        assert.equal(fake.sent.length, 1, `${label}: no retry`);
    }
    const failed = await run(PEER, fakeTransport(() => ({ code: 500, message: '测试失败', data: null })));
    assert.equal(failed.code, 1);
    assert.match(failed.err, /\[PLATFORM_ERROR\].*code 500 — 测试失败/);
    // code 0 is the usual success code and still passes.
    const zero = await run(PEER, fakeTransport(() => peerAnswer([goods(1)], { code: 0 })));
    assert.equal(zero.code, 0, zero.err);
    const login = await run(PEER, fakeTransport(() => ({ code: 10008, message: '登录信息已失效，请重新登录~' })));
    assert.equal(login.code, 77);
    // code as a string is not the number the platform sent: not rewritten.
    const asText = await run(PEER, fakeTransport(() => peerAnswer([goods(1)], { code: '200' })));
    assert.equal(asText.code, 1);
    // An error HTTP status with code 200 in the body is not rewritten: it fails, and nothing is printed as a result.
    const badStatus = fakeTransport(() => peerAnswer([goods(1)]), { status: 500 });
    const st = await run(PEER, badStatus);
    assert.equal(st.code, 1, 'HTTP 500 with code 200 in the body is not success');
    assert.match(st.err, /\[HTTP_STATUS\].*HTTP 500, although the body says code 200/);
    assert.equal(st.out, '');
});

test('chance-peer-goods: a wall on the way is exit 76, whatever code the body carries; a wall at the token step means the request itself was not sent', async () => {
    const wall = fakeTransport(() => peerAnswer([goods(1)]), { status: 429 });
    const r = await run(PEER, wall);
    assert.equal(r.code, 76);
    assert.match(r.err, /\[RISK_CONTROL\]/);
    assert.equal(r.out, '');
    const file = sessionAt(['fxg']);
    const fetch = fakeFetch(({ url }) => (url.pathname === '/getSecsdkCsrfToken' ? new Response('{}', { status: 429 }) : peerAnswer([goods(1)])));
    const http = await runHttp([...PEER, '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(http.code, 76);
    assert.match(http.err, /anti-forgery token step; the request itself was not sent/);
    assert.deepEqual(fetch.calls.map((c) => c.method), ['HEAD'], 'only the token request went out, and nothing was retried');
    assert.equal(http.out, '');
});

test('chance-peer-goods: an empty list is legitimate; a changed answer is SCHEMA_MISMATCH', async () => {
    const empty = await run(PEER, fakeTransport(() => peerAnswer([])));
    assert.equal(empty.code, 0, empty.err);
    assert.deepEqual(empty.json().rows, []);
    assert.equal(empty.json().returned, 0);
    const bad = {
        'no data': { code: 200, message: '' },
        'data is null': { code: 200, message: '', data: null },
        'list missing': { code: 200, message: '', data: {} },
        'list null': { code: 200, message: '', data: { peer_shop_top_sale_goods_info_list: null } },
        'list is an object': { code: 200, message: '', data: { peer_shop_top_sale_goods_info_list: {} } },
        'row without product_id': { code: 200, message: '', data: { peer_shop_top_sale_goods_info_list: [goods(1), { product_name: 'x' }] } },
    };
    for (const [label, answer] of Object.entries(bad)) {
        const fake = fakeTransport(() => answer);
        const r = await run(PEER, fake);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.equal(fake.sent.length, 1, `${label}: no retry`);
    }
});

test('chance-peer-goods: usage errors come before any request; --raw keeps the whole goods and the code the platform sent', async () => {
    const without = (flag) => { const i = PEER.indexOf(flag); return [...PEER.slice(0, i), ...PEER.slice(i + 2)]; };
    for (const [argv, message] of [
        [without('--shop-id'), /--shop-id is required/],
        [without('--industry-id'), /--industry-id is required/],
        [without('--first-cid'), /--first-cid is required/],
        [without('--second-cid'), /--second-cid is required/],
        [[...without('--shop-id'), '--shop-id', 'abc'], /--shop-id must be a shop id of digits/],
        [[...without('--shop-id'), '--shop-id', '0123'], /--shop-id must be a shop id of digits/],
        [[...PEER, '--third-cid', 'x'], /--third-cid must be a positive whole number/],
        [[...PEER, '--page-size', '5'], /unknown option --page-size/],
        [[...PEER, '--limit', '5'], /unknown option --limit/],
    ]) {
        const fake = neverSent();
        const r = await run(argv, fake);
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, message, argv.join(' '));
        assertUntouched(fake, argv.join(' '));
    }
    const answer = peerAnswer([goods(1)]);
    const raw = await run([...PEER, '--raw'], fakeTransport(() => answer));
    assert.equal(raw.code, 0, raw.err);
    assert.deepEqual(raw.json().rows, [answer.data.peer_shop_top_sale_goods_info_list[0]]);
    assert.equal(raw.json().rows[0].qr_code, 'data:image/png;base64,BBBB');
});

test('chance-peer-goods over HTTP: the same POST after the token step; a 0-byte 200 is SCHEMA_MISMATCH, one request, never an empty list', async () => {
    const file = sessionAt(['fxg']);
    const fetch = fakeFetch(tokenOr(peerAnswer([goods(1)])));
    const r = await runHttp([...PEER, '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fetch.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`),
        ['HEAD /getSecsdkCsrfToken', 'POST /api/commop/business_chance_center/peer_shop_top_sale_goods_info']);
    assert.deepEqual(JSON.parse(fetch.calls[1].body).shop_id, '100000001');
    assert.equal(r.json().transport.kind, 'http');
    assert.deepEqual(r.json().rows.map((x) => x.productId), ['1000000000000000001']);

    const empty = fakeFetch(({ url }) => (url.pathname === '/getSecsdkCsrfToken'
        ? new Response(null, { status: 200, headers: { 'x-ware-csrf-token': '0,FAKE-TOKEN,86400' } }) : new Response('', { status: 200 })));
    const bad = await runHttp([...PEER, '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(bad.code, 1);
    assert.match(bad.err, /\[SCHEMA_MISMATCH\].*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(empty.calls.filter((c) => c.method === 'POST').length, 1);
    assert.equal(bad.out, '');
});

// ---------------------------------------------------------------------------------------------------------------------
// fxg chance-cards

const card = (type, { first = 1000000001, second = null, third = null, leaf = null, peerShopId = null, peerShopName = null, industry = null } = {}) => ({
    rank_card_type: type,
    filter_param: { category: { first_cid: first, second_cid: second, third_cid: third, fourth_cid: null, leaf_cid: leaf }, peer_shop_id: peerShopId, industry_id: industry },
    peer_shop_name: peerShopName,
});
const CARDS = ['fxg', 'chance-cards'];

test('chance-cards sends { terminal_type: 0 } and projects the cards; levels and peer shop a card lacks are null', async () => {
    const fake = fakeTransport(() => ({
        code: 0, message: 'success', data: [
            card(0, { second: 1000000002, third: 1000000003, leaf: 1000000003, industry: 9 }),
            card(3),
            card(4, { second: 1000000002, peerShopId: 100000001, peerShopName: '测试同行店', industry: 9 }),
        ],
    }));
    const r = await run(CARDS, fake);
    assert.equal(r.code, 0, r.err);
    const req = fake.sent[0];
    assert.equal(req.method, 'POST');
    assert.equal(pathOf(req), '/api/commop/business_chance_center/rank_card');
    assert.equal(new URL(req.url).search, '');
    assert.deepEqual(bodyOf(req), { terminal_type: 0 });
    const res = r.json();
    assert.deepEqual(res.request, { terminalType: 0 });
    assert.equal(res.total, null);
    assert.equal(res.complete, null);
    assert.equal(res.returned, 3);
    assert.deepEqual(res.rows, [
        { type: 0, category: { firstCid: 1000000001, secondCid: 1000000002, thirdCid: 1000000003, fourthCid: null, leafCid: 1000000003 }, peerShopId: null, peerShopName: null, industryId: 9 },
        { type: 3, category: { firstCid: 1000000001, secondCid: null, thirdCid: null, fourthCid: null, leafCid: null }, peerShopId: null, peerShopName: null, industryId: null },
        { type: 4, category: { firstCid: 1000000001, secondCid: 1000000002, thirdCid: null, fourthCid: null, leafCid: null }, peerShopId: 100000001, peerShopName: '测试同行店', industryId: 9 },
    ]);
});

test('chance-cards: an empty card list is legitimate (and a real type 0 is a card, not a missing one); a changed answer is SCHEMA_MISMATCH', async () => {
    const empty = await run(CARDS, fakeTransport(() => ({ code: 0, message: 'success', data: [] })));
    assert.equal(empty.code, 0, empty.err);
    assert.deepEqual(empty.json().rows, []);
    const zero = await run(CARDS, fakeTransport(() => ({ code: 0, message: 'success', data: [card(0)] })));
    assert.equal(zero.json().rows[0].type, 0);
    const bad = {
        'no data': { code: 0, message: 'success' },
        'data null': { code: 0, message: 'success', data: null },
        'data is an object': { code: 0, message: 'success', data: { a: 1 } },
        'card without rank_card_type': { code: 0, message: 'success', data: [{ filter_param: {} }] },
        'rank_card_type is text': { code: 0, message: 'success', data: [{ rank_card_type: 'x', filter_param: {} }] },
        'card without filter_param': { code: 0, message: 'success', data: [{ rank_card_type: 3 }] },
        'filter_param is a list': { code: 0, message: 'success', data: [{ rank_card_type: 3, filter_param: [] }] },
    };
    for (const [label, answer] of Object.entries(bad)) {
        const fake = fakeTransport(() => answer);
        const r = await run(CARDS, fake);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.equal(fake.sent.length, 1, label);
    }
});

test('chance-cards: platform errors and login answers; usage errors before any request; --raw keeps whole cards', async () => {
    assert.match((await run(CARDS, fakeTransport(() => ({ code: 500, message: '测试错误' })))).err, /\[PLATFORM_ERROR\].*code 500 — 测试错误/);
    assert.equal((await run(CARDS, fakeTransport(() => ({ code: 10008, message: '登录信息已失效，请重新登录~' })))).code, 77);
    for (const argv of [[...CARDS, '--limit', '2'], [...CARDS, '--first-cid', '5'], [...CARDS, '--transport', 'ftp']]) {
        const fake = neverSent();
        const r = await run(argv, fake);
        assert.equal(r.code, 2, argv.join(' '));
        assertUntouched(fake, argv.join(' '));
    }
    const answer = { code: 0, message: 'success', data: [{ ...card(4, { peerShopId: 100000001 }), extra_field: 'x' }] };
    const raw = await run([...CARDS, '--raw'], fakeTransport(() => answer));
    assert.deepEqual(raw.json().rows, answer.data);
});

// ---------------------------------------------------------------------------------------------------------------------
// fxg chance-statistics

const STAT_FIELDS = chanceStatistics.FIELDS;
// A made-up answer: every count 0 except the benchmark figures; the date is Beijing midnight 2026-09-27 (as epoch seconds).
const DATE_SECONDS = Date.UTC(2026, 8, 26, 16, 0, 0) / 1000;
const statData = (over = {}) => ({
    ...Object.fromEntries(STAT_FIELDS.map((f) => [f, f.endsWith('_peer_excellent') ? 12.5 : 0])),
    Offline_Data_Statistics_Date: DATE_SECONDS, ...over,
});
const statAnswer = (data) => ({ code: 0, message: '', data, base_resp: { status_code: 200, status_message: 'success' } });
const STATS = ['fxg', 'chance-statistics'];

test('chance-statistics sends the page\'s GET (terminal_type=0, no _lid) and projects all 20 numbers by the platform\'s names; zeros stay 0', async () => {
    const fake = fakeTransport(() => statAnswer(statData({ all_submit_record_cnt: 4, offline_latest30_submit_approved_gmv: 250, offline_latest30_submit_approved_cnt_peer_excellent: 9 })));
    const r = await run(STATS, fake);
    assert.equal(r.code, 0, r.err);
    const req = fake.sent[0];
    assert.equal(req.method, 'GET');
    assert.equal(req.body, null);
    assert.equal(pathOf(req), '/api/commop/business_chance_center/clue/my/statistics');
    assert.deepEqual([...new URL(req.url).searchParams], [['terminal_type', '0']]);
    const res = r.json();
    assert.deepEqual(res.request, { terminalType: 0 });
    assert.equal(res.missing, undefined);
    assert.equal(STAT_FIELDS.length, 20);
    assert.equal(Object.keys(res.statistics).length, 21, '20 numbers and offlineDataDate');
    assert.equal(res.statistics.allSubmitRecordCnt, 4);
    assert.equal(res.statistics.allSubmitRecordLatest30Cnt, 0, 'a real zero stays 0');
    assert.equal(res.statistics.offlineLatest30SubmitApprovedGmv, 250);
    assert.equal(res.statistics.offlineLatest30SubmitApprovedCntPeerExcellent, 9);
    assert.equal(res.statistics.offlineLatest30SubmitApprovedGmvPeerExcellent, 12.5);
    assert.equal(res.statistics.offlineLatest30SubmitApprovedSearchboostExposureCntPrevious, 0);
    assert.equal(res.statistics.allAutoSubmitRecordLatestCnt, 0);
    assert.equal(res.statistics.hotItemTaskNotApprovedCnt, 0);
    assert.equal(res.statistics.offlineDataStatisticsDate, DATE_SECONDS);
    assert.equal(res.statistics.offlineDataDate, '2026-09-27');
    assert.equal(chanceStatistics.camel('all_submit_recordLatest30_cnt'), 'allSubmitRecordLatest30Cnt');
    assert.equal(chanceStatistics.camel('Offline_Data_Statistics_Date'), 'offlineDataStatisticsDate');
});

test('chance-statistics: a missing field is null and listed; an answer with none of the 20, or without data, is SCHEMA_MISMATCH', async () => {
    const partial = statData();
    delete partial.all_submit_record_cnt;
    delete partial.Offline_Data_Statistics_Date;
    const r = await run(STATS, fakeTransport(() => statAnswer(partial)));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().missing, ['all_submit_record_cnt', 'Offline_Data_Statistics_Date']);
    assert.equal(r.json().statistics.allSubmitRecordCnt, null, 'missing is null, not 0');
    assert.equal(r.json().statistics.offlineDataDate, null);
    for (const [label, answer] of Object.entries({
        'no fields at all': statAnswer({}),
        'unrelated fields only': statAnswer({ some_other: 1 }),
        'data missing': { code: 0, message: '' },
        'data null': { code: 0, message: '', data: null },
        'data is a list': { code: 0, message: '', data: [1] },
    })) {
        const fake = fakeTransport(() => answer);
        const bad = await run(STATS, fake);
        assert.equal(bad.code, 1, label);
        assert.match(bad.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.equal(fake.sent.length, 1, label);
    }
});

test('chance-statistics: a field that is present but not a number is SCHEMA_MISMATCH; a null is "no value" (null, listed as missing), never a number', async () => {
    for (const [label, value] of [['a string', 'x'], ['a numeric string', '5'], ['a boolean', true], ['a list', [1]], ['an object', { a: 1 }]]) {
        const fake = fakeTransport(() => statAnswer(statData({ all_submit_record_cnt: value })));
        const r = await run(STATS, fake);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\].*"all_submit_record_cnt" is .*, not a number/, label);
        assert.equal(r.out, '', `${label}: nothing is printed as a result`);
        assert.equal(fake.sent.length, 1, `${label}: no retry`);
    }
    // The date is one of the 20 fields and follows the same rule (it is what offlineDataDate is made from).
    for (const value of ['2026-09-27', true, [1], {}]) {
        const fake = fakeTransport(() => statAnswer(statData({ Offline_Data_Statistics_Date: value })));
        const r = await run(STATS, fake);
        assert.equal(r.code, 1, JSON.stringify(value));
        assert.match(r.err, /\[SCHEMA_MISMATCH\].*"Offline_Data_Statistics_Date" is .*, not a number/);
    }
    // A null is what "no value" looks like: null in the projection and listed, not a 0 and not silently absent from `missing`.
    const nulls = await run(STATS, fakeTransport(() => statAnswer(statData({ all_submit_record_cnt: null, offline_latest30_submit_approved_gmv_peer_excellent: null }))));
    assert.equal(nulls.code, 0, nulls.err);
    assert.deepEqual(nulls.json().missing, ['all_submit_record_cnt', 'offline_latest30_submit_approved_gmv_peer_excellent']);
    assert.equal(nulls.json().statistics.allSubmitRecordCnt, null);
    assert.equal(nulls.json().statistics.offlineLatest30SubmitApprovedGmvPeerExcellent, null);
    assert.equal(nulls.json().statistics.allSubmitRecordLatest30Cnt, 0, 'the fields that carry a real 0 keep it');
    const allNull = await run(STATS, fakeTransport(() => statAnswer(Object.fromEntries(STAT_FIELDS.map((f) => [f, null])))));
    assert.equal(allNull.code, 1, 'twenty nulls are no statistics');
    assert.match(allNull.err, /\[SCHEMA_MISMATCH\].*none of the 20/);
    // Negative and fractional numbers are numbers; --raw does not look inside the fields.
    const odd = await run(STATS, fakeTransport(() => statAnswer(statData({ all_submit_record_cnt: -3, offline_latest30_submit_approved_gmv: 1.25 }))));
    assert.equal(odd.code, 0, odd.err);
    assert.equal(odd.json().statistics.allSubmitRecordCnt, -3);
    const raw = await run([...STATS, '--raw'], fakeTransport(() => statAnswer(statData({ all_submit_record_cnt: 'x' }))));
    assert.equal(raw.code, 0, raw.err);
    assert.equal(raw.json().response.data.all_submit_record_cnt, 'x');
});

test('chance-statistics: platform error and login answer; usage errors before any request; --raw keeps the whole answer (even an odd one)', async () => {
    assert.match((await run(STATS, fakeTransport(() => ({ code: 500, message: '测试错误' })))).err, /\[PLATFORM_ERROR\].*code 500 — 测试错误/);
    assert.equal((await run(STATS, fakeTransport(() => ({ code: 10008, message: '登录信息已失效，请重新登录~' })))).code, 77);
    const fake = neverSent();
    assert.equal((await run([...STATS, '--limit', '1'], fake)).code, 2);
    assertUntouched(fake, 'chance-statistics --limit 1');
    const answer = statAnswer(statData());
    const raw = await run([...STATS, '--raw'], fakeTransport(() => answer));
    assert.deepEqual(raw.json().response, answer);
    assert.equal(raw.json().statistics, undefined);
    const odd = await run([...STATS, '--raw'], fakeTransport(() => statAnswer({ new_shape: true })));
    assert.equal(odd.code, 0, 'raw is how a changed answer is looked at');
    assert.deepEqual(odd.json().response.data, { new_shape: true });
    assert.equal((await run([...STATS, '--raw'], fakeTransport(() => ({ code: 0, message: '' })))).code, 1, 'but data has to be there');
});

/** One minimal valid call of each 商机 command: its arguments and an answer it accepts. */
const CASES = {
    'chance-rank': [['--first-cid', '1000000001', '--second-cid', '1000000002'], rankAnswer([clueItem(1)])],
    'chance-user-select': [['--first-cid', '1000000001'], pickAnswer([pick(1)])],
    'chance-peer-goods': [['--shop-id', '100000001', '--industry-id', '9', '--first-cid', '1000000001', '--second-cid', '1000000002'], peerAnswer([goods(1)])],
    'chance-cards': [[], { code: 0, message: 'success', data: [card(4)] }],
    'chance-statistics': [[], statAnswer(statData())],
};

test('every 商机 command closes the transport it made — on a result, a changed answer, a platform error, a login answer and a wall', async () => {
    for (const [name, [args, ok]] of Object.entries(CASES)) {
        for (const [path, handler, status, code] of [
            ['a result', () => ok, 200, 0],
            ['a changed answer', () => ({ code: 0, message: '' }), 200, 1],
            ['a platform error', () => ({ code: 500, message: '测试错误' }), 200, 1],
            ['a login answer', () => ({ code: 10008, message: '登录信息已失效，请重新登录~' }), 200, 77],
            ['a wall', () => ok, 429, 76],
        ]) {
            const fake = fakeTransport(handler, { status });
            const r = await run(['fxg', name, ...args], fake);
            assert.equal(r.code, code, `${name} / ${path}: ${r.err}`);
            assert.equal(fake.made, 1, `${name} / ${path}: one transport was made`);
            assert.equal(fake.closed, 1, `${name} / ${path}: and it was closed`);
            assert.equal(fake.sent.length, 1, `${name} / ${path}: one request, no retry`);
        }
    }
});

test('every 商机 data request carries the page\'s Agw-Js-Conv: str header, nothing else custom, and no signature parameter', async () => {
    for (const [name, [args, answer]] of Object.entries(CASES)) {
        const fake = fakeTransport(() => answer);
        const r = await run(['fxg', name, ...args], fake);
        assert.equal(r.code, 0, `${name}: ${r.err}`);
        const custom = fake.sent[0].headers.map(([k]) => k.toLowerCase()).filter((k) => k !== 'content-type');
        assert.deepEqual(custom, ['agw-js-conv'], name);
        const keys = [...new URL(fake.sent[0].url).searchParams.keys()];
        for (const banned of ['a_bogus', 'verifyFp', 'fp', '_lid', '_', 's', 'msToken']) assert.equal(keys.includes(banned), false, `${name} does not send ${banned}`);
        const body = fake.sent[0].body ? JSON.parse(fake.sent[0].body) : {};
        assert.equal('_lid' in body, false, `${name} does not send _lid`);
    }
});

// ---------------------------------------------------------------------------------------------------------------------
// The 商机 family over HTTP (fxg chance-rank stands for it): the same request, the token step, and no "no data" from an empty 200.

const tokenOr = (answer) => ({ url }) => (url.pathname === '/getSecsdkCsrfToken'
    ? new Response(null, { status: 200, headers: { 'x-ware-csrf-token': '0,FAKE-TOKEN,86400' } })
    : answer);

test('chance-rank over HTTP: the same POST body after the token step, no browser, and the transport says how it travelled', async () => {
    const file = sessionAt(['fxg']);
    const fetch = fakeFetch(tokenOr(rankAnswer([clueItem(7000001)])));
    const r = await runHttp([...RANK, '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fetch.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`),
        ['HEAD /getSecsdkCsrfToken', 'POST /api/commop/business_chance_center/clue/rank']);
    const post = fetch.calls[1];
    assert.deepEqual(JSON.parse(post.body), {
        rank_type: 4, recently_day_type: 2, category_path: { first_cid: 1000000001, second_cid: 1000000002 }, page: { current: 1, page_size: 10 },
    });
    assert.equal(new URL(post.url).search, '');
    assert.equal(post.headers['x-secsdk-csrf-token'], 'FAKE-TOKEN');
    assert.equal(post.headers['content-type'], 'application/json;charset=UTF-8');
    assert.equal(post.headers['agw-js-conv'], 'str');
    const res = r.json();
    assert.deepEqual(res.rows.map((x) => x.clueId), [7000001]);
    assert.equal(res.transport.kind, 'http');
    assert.equal(res.transport.pageSignature, false);
    assert.equal(res.transport.platformRequests, 2);
    assert.doesNotMatch(r.out + r.err, /FAKE-TOKEN|FAKE-SESSION-VALUE/);
});

test('chance-rank over HTTP: a 200 with a 0-byte body is SCHEMA_MISMATCH with exactly one request sent, not an empty ranking', async () => {
    const file = sessionAt(['fxg']);
    const fetch = fakeFetch(({ url }) => (url.pathname === '/getSecsdkCsrfToken'
        ? new Response(null, { status: 200, headers: { 'x-ware-csrf-token': '0,FAKE-TOKEN,86400' } })
        : new Response('', { status: 200 })));
    const r = await runHttp([...RANK, '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(r.code, 1);
    assert.match(r.err, /\[SCHEMA_MISMATCH\].*not JSON \(HTTP 200, 0 bytes\)/);
    assert.match(r.err, /--transport page/);
    assert.equal(r.out, '');
    assert.equal(fetch.calls.filter((c) => c.method === 'POST').length, 1, 'the command\'s request was sent once and not retried');
    assert.equal(fetch.calls.length, 2, 'the token request plus the one request');
});

// The commands above each have an HTTP test of their own (chance-rank, chance-peer-goods) or none: the rest go through one table.
// The request is the page's, a POST comes after the token step and a GET does not, and a 200 with no body is never "no rows".

test('the other 商机 commands over HTTP: the same request (a POST after the token step, a GET without), and a 0-byte 200 is SCHEMA_MISMATCH with one request — not an empty list', async () => {
    const file = sessionAt(['fxg']);
    const shapes = {
        'chance-user-select': ['POST', '/api/commop/business_chance_center/user_select/top_product', true],
        'chance-cards': ['POST', '/api/commop/business_chance_center/rank_card', true],
        'chance-statistics': ['GET', '/api/commop/business_chance_center/clue/my/statistics', false],
    };
    for (const [name, [method, path, hasBody]] of Object.entries(shapes)) {
        const [args, ok] = CASES[name];
        const argv = ['fxg', name, ...args, '--transport', 'http', '--session-file', file];
        const fetch = fakeFetch(tokenOr(ok));
        const r = await runHttp(argv, { fetch, extra: { commands: COMMANDS } });
        assert.equal(r.code, 0, `${name}: ${r.err}`);
        assert.deepEqual(fetch.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`),
            [...(method === 'POST' ? ['HEAD /getSecsdkCsrfToken'] : []), `${method} ${path}`], name);
        const request = fetch.calls.at(-1);
        assert.equal(request.headers['agw-js-conv'], 'str', `${name}: the page's own header travels over HTTP too`);
        assert.equal(request.headers['content-type'], hasBody ? 'application/json;charset=UTF-8' : undefined, `${name}: a JSON body says so, a GET has none`);
        assert.equal(r.json().transport.kind, 'http', name);
        assert.equal(r.json().transport.pageSignature, false, name);
        assert.equal(r.json().transport.platformRequests, method === 'POST' ? 2 : 1, name);
        assert.doesNotMatch(r.out + r.err, /FAKE-TOKEN|FAKE-SESSION-VALUE/, name);

        const empty = fakeFetch(({ url }) => (url.pathname === '/getSecsdkCsrfToken'
            ? new Response(null, { status: 200, headers: { 'x-ware-csrf-token': '0,FAKE-TOKEN,86400' } })
            : new Response('', { status: 200 })));
        const bad = await runHttp(argv, { fetch: empty, extra: { commands: COMMANDS } });
        assert.equal(bad.code, 1, name);
        assert.match(bad.err, /\[SCHEMA_MISMATCH\].*not JSON \(HTTP 200, 0 bytes\)/, name);
        assert.equal(bad.out, '', name);
        assert.equal(empty.calls.filter((c) => c.method !== 'HEAD').length, 1, `${name}: the command's request was sent once and not retried`);
    }
});
