import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as mod from '../src/commands/compass/search-diagnosis.mjs';
import { CARDS_PATH, PERMISSION_PATH, RANGE_PATH, diagnosisCardsOf, diagnosisWindow, estimateUnitOf, permissionOf } from '../src/commands/compass/search-diagnosis.mjs';
import { readCard } from '../src/commands/compass/unify-cards-common.mjs';
import { damaged, fakeTransport, headerOf, query, run } from './compass-analysis-harness.mjs';
import { fakeFetch, run as runHttpMain, sessionAt } from './http-helpers.mjs';

// 罗盘 搜索 诊断 cards: permission → the diagnosis picker's date configuration → batch_tool_card_v2. Every id, text and number is made up; the shapes are the ones the 2026-09-28
// capture of the 搜索 › 流量分析 page showed (two cards; the date configuration in the one shape all 48 captured data_range_v2 answers had).

const cmds = { compass: { 'search-diagnosis': mod } };
const go = (argv, fake) => run(['compass', 'search-diagnosis', ...argv], fake, cmds);
const BJ = (d) => Date.parse(`${d}T00:00:00+08:00`) / 1000;
const txt = (s) => ({ cell_type: 1, value: { unit: 1, value_str: s } });

const permission = (ok = true) => ({ st: 0, msg: '', data: { is_permission: ok } });
const range = ({ with21 = true } = {}) => ({
    st: 0, msg: '',
    data: {
        activity_info: [], common_use_type: [21], current_date: BJ('2026-09-29'), max_date: BJ('2026-09-27'), no_common_use_type: [],
        data_range_map: with21 ? { 21: { max_date: BJ('2026-09-26'), max_range: 7, min_date: BJ('2026-09-20') } } : { 2: { max_date: BJ('2026-09-27'), max_range: 1, min_date: BJ('2026-01-01') } },
    },
});
const products = (n) => Array.from({ length: n }, (_, i) => ({ product_id: `30000000000000000${10 + i}`, product_image: 'https://example.invalid/p.png', product_name: `测试商品${i}` }));
const cards = () => ({
    st: 0, msg: '',
    data: {
        module_data: {
            search_zone_diagnosis: {
                data_type: 100,
                slice_compass_general_unify_card_value: [
                    {
                        card_id: 'card_test_1', card_type_str: '1_2_0',
                        data: {
                            main_benefit_desc: txt('测试：提升搜索曝光'), main_benefit_label: txt('测试标签'),
                            main_button_list: { button_list: [{ code: 'test_optimize', title: '测试去优化', tracing_data: '{"action_code":"t"}', url: 'https://example.invalid/a' }], cell_type: 50 },
                            product_cnt: txt('12'), product_list: { cell_type: 70, product_list: products(3) },
                            secondary_benefit_desc: txt('测试：预计带来'), secondary_benefit_estimate_unit: txt('price'), secondary_benefit_estimate_value: txt('12000'),
                            secondary_button_list: { cell_type: 50 }, title: txt('测试标题一'),
                        },
                        extra: { ab_info: '', card_type: '1', sub_card_type: '2' }, meta: [], tracing_data: '{"card_type":"1","product_id_list":"x"}',
                    },
                    {
                        card_id: 'card_test_2', card_type_str: '4_1_0',
                        data: {
                            main_benefit_label: txt('测试标签二'), title: txt('测试标题二'),
                            secondary_button_list: { cell_type: 50, button_list: [{ code: 'comment_strategy', title: '测试攻略', url: 'https://example.invalid/s' }] },
                            score: { cell_type: 1, value: { unit: 5, value: 7 } },
                        },
                        extra: { card_type: '4', sub_card_type: '1', ab_info: '' }, meta: [], tracing_data: '{}',
                    },
                ],
            },
        },
    },
});
const platform = ({ perm = permission(), rng = range(), crd = cards() } = {}) => (req) => {
    const p = new URL(req.url).pathname;
    return p === PERMISSION_PATH ? perm : p === RANGE_PATH ? rng : p === CARDS_PATH ? crd : { st: 999, msg: `unexpected ${p}` };
};
const list = (a) => a.data.module_data.search_zone_diagnosis.slice_compass_general_unify_card_value;

test('search-diagnosis: the page\'s three requests in its order — permission, the picker\'s date configuration, the cards with source_biz_type 1 and that window — each with Agw-Js-Conv only', async () => {
    const fake = fakeTransport(platform());
    const r = await go([], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map((q) => [q.method, new URL(q.url).pathname]), [['GET', PERMISSION_PATH], ['GET', RANGE_PATH], ['GET', CARDS_PATH]]);
    const [p, d, c] = fake.sent;
    assert.deepEqual(query(p), {});
    assert.deepEqual([...new URL(d.url).searchParams.entries()], [['data_type', 'search_operation_diagnosis'], ['path', '/shop/search/traffic-analysis']]);
    assert.deepEqual([...new URL(c.url).searchParams.entries()], [
        ['source_biz_type', '1'], ['date_type', '21'], ['end_date', '2026/09/26 00:00:00'], ['begin_date', '2026/09/20 00:00:00'], ['activity_id', ''], ['is_activity', 'false'],
    ], 'the captured key order, the window being the configuration\'s 21 entry');
    for (const q of fake.sent) {
        assert.deepEqual(q.headers, [['Agw-Js-Conv', 'str']]);
        assert.equal(q.body, null);
    }
    assert.equal(headerOf(c, 'x-e2e-platform'), undefined);
    assert.deepEqual([fake.box.made, fake.box.closed], [1, 1]);
    assert.deepEqual(r.json().window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-20', end: '2026-09-26', from: 'data_range_map 21' });
});

test('search-diagnosis: the cards — the known cells, every value cell as sent, products without images, buttons of both lists, and the number cells read as numbers', async () => {
    const r = await go([], fakeTransport(platform()));
    assert.equal(r.code, 0, r.err);
    const j = r.json();
    assert.equal(j.permitted, true);
    assert.equal(j.count, 2);
    assert.deepEqual(j.cards[0], {
        cardId: 'card_test_1', type: '1_2_0', extra: { ab_info: '', card_type: '1', sub_card_type: '2' }, title: '测试标题一', productCount: 12, estimate: 12000, estimateUnit: 'price',
        fields: {
            main_benefit_desc: '测试：提升搜索曝光', main_benefit_label: '测试标签', product_cnt: '12', secondary_benefit_desc: '测试：预计带来',
            secondary_benefit_estimate_unit: 'price', secondary_benefit_estimate_value: '12000', title: '测试标题一',
        },
        units: {
            main_benefit_desc: 1, main_benefit_label: 1, product_cnt: 1, secondary_benefit_desc: 1, secondary_benefit_estimate_unit: 1, secondary_benefit_estimate_value: 1, title: 1,
        },
        products: [0, 1, 2].map((i) => ({ cell: 'product_list', productId: `30000000000000000${10 + i}`, name: `测试商品${i}` })),
        buttons: [{ cell: 'main_button_list', code: 'test_optimize', title: '测试去优化', url: 'https://example.invalid/a' }],
        unread: [],
    });
    assert.deepEqual(j.cards[1].buttons, [{ cell: 'secondary_button_list', code: 'comment_strategy', title: '测试攻略', url: 'https://example.invalid/s' }]);
    assert.deepEqual([j.cards[1].productCount, j.cards[1].estimate, j.cards[1].estimateUnit, j.cards[1].fields.score], [null, null, null, 7], 'a card kind without those cells; a numeric cell stays a number');
    assert.deepEqual(j.cards[1].units, { main_benefit_label: 1, title: 1, score: 5 }, 'each value cell\'s unit code, the number cell\'s included');
    assert.doesNotMatch(r.out, /p\.png|action_code|product_id_list/, 'images and the platform\'s tracking data are left out');
});

test('search-diagnosis: the estimate\'s unit follows the page\'s rule — the named word on the 4_x_0 card types (number when none), else price or a ratio', () => {
    assert.equal(estimateUnitOf('4_1_0', { secondary_benefit_estimate_unit: 'percent' }, 3), 'percent', 'the word itself on a 4_x_0 card');
    assert.equal(estimateUnitOf('4_2_0', {}, 3), 'number', 'no word on a 4_x_0 card: number');
    assert.equal(estimateUnitOf('4_3_0', { secondary_benefit_estimate_unit: null }, 3), 'number');
    assert.equal(estimateUnitOf('1_2_0', { secondary_benefit_estimate_unit: 'price' }, 3), 'price');
    assert.equal(estimateUnitOf('1_2_0', { secondary_benefit_estimate_unit: 'number' }, 3), 'ratio', 'off the 4_x_0 types only price is named: the rest is shown as a ratio');
    assert.equal(estimateUnitOf('4_1_1', {}, 3), 'ratio', 'the type must match whole');
    assert.equal(estimateUnitOf('4_1_0', { secondary_benefit_estimate_unit: 'price' }, null), null, 'no estimate: no unit');
});

test('search-diagnosis: a card\'s texts are read whatever their unit, as the page reads them; the estimate alone is no value under unit 6 (the page\'s one unit check), and units say which', () => {
    const a = cards();
    list(a)[0].data.secondary_benefit_estimate_value = { cell_type: 1, value: { unit: 6, value_str: '120' } };
    list(a)[0].data.product_cnt = { cell_type: 1, value: { unit: 6, value_str: '9' } };
    list(a)[0].data.title = { cell_type: 1, value: { unit: 6, value_str: '测试标题六' } };
    const j = diagnosisCardsOf(a)[0];
    assert.deepEqual([j.fields.secondary_benefit_estimate_value, j.estimate, j.estimateUnit], ['120', null, null], 'the estimate\'s text as sent, but no estimate: the page does not show one under unit 6');
    assert.deepEqual([j.fields.product_cnt, j.productCount], ['9', 9], 'the page shows 「9 个商品」: it reads product_cnt\'s text whatever the unit');
    assert.equal(j.title, '测试标题六', 'the page shows the title whatever its unit');
    assert.deepEqual([j.units.secondary_benefit_estimate_value, j.units.product_cnt, j.units.title, j.units.main_benefit_desc], [6, 6, 6, 1], 'the unit codes tell a unit-6 cell from the rest');
    const b = cards();
    list(b)[0].data.secondary_benefit_estimate_unit = { cell_type: 1, value: { unit: 6, value_str: 'price' } };
    list(b)[0].data.secondary_benefit_estimate_value = { cell_type: 1, value: { unit: 3, value_str: '50' } };
    assert.deepEqual([diagnosisCardsOf(b)[0].estimate, diagnosisCardsOf(b)[0].estimateUnit], [50, 'price'], 'the unit word is read whatever its own unit, as the page reads it');
    const c = cards();
    list(c)[0].data.secondary_benefit_estimate_value = { cell_type: 1, value: { unit: 6, value: 0 } };
    assert.deepEqual([diagnosisCardsOf(c)[0].fields.secondary_benefit_estimate_value, diagnosisCardsOf(c)[0].estimate], [null, null], 'a number under unit 6 is no value');
    assert.equal(readCard(list(a)[0], 'x').units.secondary_benefit_estimate_value, 6);
    assert.equal(readCard(list(cards())[0], 'x').units.title, 1);
});

test('search-diagnosis: a decimal estimate is a number (off the 4_x_0 types the page shows it as a ratio); 0 and below keep their unit; a text that is not a plain decimal is no number', () => {
    const at = (type, value, word = txt('number')) => {
        const a = cards();
        list(a)[0].card_type_str = type;
        list(a)[0].data.secondary_benefit_estimate_value = txt(value);
        list(a)[0].data.secondary_benefit_estimate_unit = word;
        return diagnosisCardsOf(a)[0];
    };
    assert.deepEqual([at('1_2_0', '0.15').estimate, at('1_2_0', '0.15').estimateUnit], [0.15, 'ratio']);
    assert.deepEqual([at('4_2_0', '2.5').estimate, at('4_2_0', '2.5').estimateUnit], [2.5, 'number']);
    assert.deepEqual([at('1_2_0', '0', txt('price')).estimate, at('1_2_0', '0', txt('price')).estimateUnit], [0, 'price'], 'an estimate of 0 keeps the unit of its number (the page shows only estimates above 0)');
    assert.deepEqual([at('4_1_0', '-3').estimate, at('4_1_0', '-3').estimateUnit], [-3, 'number']);
    assert.deepEqual([at('1_2_0', '1,200').estimate, at('1_2_0', '1,200').estimateUnit, at('1_2_0', '1,200').fields.secondary_benefit_estimate_value], [null, null, '1,200'], 'not a plain decimal: no number, the text stays in fields');
    const d = cards();
    list(d)[0].data.product_cnt = txt('12.5');
    assert.equal(diagnosisCardsOf(d)[0].productCount, 12.5);
});

test('search-diagnosis: is_permission false is the page\'s 「无权访问」 — the run ends after the first request, permitted false, no cards, exit 0', async () => {
    const fake = fakeTransport(platform({ perm: permission(false) }));
    const r = await go([], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    assert.deepEqual([r.json().permitted, r.json().window, r.json().cards], [false, null, null]);
    const raw = await go(['--raw'], fakeTransport(platform({ perm: permission(false) })));
    assert.deepEqual(raw.json().response, { permission: permission(false) });
});

test('search-diagnosis: without a 21 entry the window is the 7 days ending max_date, as the page\'s picker computes it', async () => {
    const fake = fakeTransport(platform({ rng: range({ with21: false }) }));
    const r = await go([], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-21', end: '2026-09-27', from: 'max_date − 6 days' });
    assert.equal(query(fake.sent[2]).begin_date, '2026/09/21 00:00:00');
    assert.deepEqual(diagnosisWindow(range()), { dateType: '21', dateTypeName: '近7天', begin: '2026-09-20', end: '2026-09-26', from: 'data_range_map 21' });
});

test('search-diagnosis: the picker takes the 21 entry only when both its bounds are set — a 0 sends it to the 7 days ending max_date; with no max_date either there is no window and no card request', async () => {
    const fallback = { dateType: '21', dateTypeName: '近7天', begin: '2026-09-21', end: '2026-09-27', from: 'max_date − 6 days' };
    assert.deepEqual(diagnosisWindow(damaged(range(), (a) => { a.data.data_range_map[21].min_date = 0; })), fallback, 'min_date 0: not 1970-01-01');
    assert.deepEqual(diagnosisWindow(damaged(range(), (a) => { a.data.data_range_map[21].max_date = 0; })), fallback, 'max_date 0');
    assert.equal(diagnosisWindow(damaged(range({ with21: false }), (a) => { a.data.max_date = 0; })), null, 'no 21 entry and no max_date: no window');
    assert.equal(diagnosisWindow(damaged(range(), (a) => { a.data.data_range_map[21].min_date = 0; a.data.max_date = 0; })), null);
    const none = damaged(range(), (a) => { a.data.data_range_map[21].max_date = 0; a.data.max_date = 0; });
    const fake = fakeTransport(platform({ rng: none }));
    const r = await go([], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 2, 'the page asks for no cards without a window, and neither does the command');
    assert.deepEqual([r.json().permitted, r.json().window, r.json().cards], [true, null, null]);
    const raw = await go(['--raw'], fakeTransport(platform({ rng: none })));
    assert.deepEqual(raw.json().response, { permission: permission(), range: none });
});

test('search-diagnosis: a changed answer at any step is SCHEMA_MISMATCH (exit 1, nothing printed) and the later steps are not asked', async () => {
    const cases = [
        ['permission without data', { perm: { st: 0, msg: '' } }, 1],
        ['is_permission a number', { perm: { st: 0, msg: '', data: { is_permission: 1 } } }, 1],
        ['is_permission missing', { perm: { st: 0, msg: '', data: {} } }, 1],
        ['a date configuration without max_date', { rng: damaged(range(), (a) => { delete a.data.max_date; }) }, 2],
        ['a date configuration whose 21 entry has text dates', { rng: damaged(range(), (a) => { a.data.data_range_map[21].min_date = '2026-09-20'; }) }, 2],
        ['cards without module_data', { crd: { st: 0, msg: '', data: {} } }, 3],
        ['cards without the search_zone_diagnosis module', { crd: damaged(cards(), (a) => { delete a.data.module_data.search_zone_diagnosis; }) }, 3],
        ['the card list an object', { crd: damaged(cards(), (a) => { a.data.module_data.search_zone_diagnosis.slice_compass_general_unify_card_value = {}; }) }, 3],
        ['a card that is null', { crd: damaged(cards(), (a) => { list(a)[1] = null; }) }, 3],
        ['a card without card_id', { crd: damaged(cards(), (a) => { delete list(a)[0].card_id; }) }, 3],
        ['a card_type_str that is a number', { crd: damaged(cards(), (a) => { list(a)[0].card_type_str = 120; }) }, 3],
        ['a card without data', { crd: damaged(cards(), (a) => { delete list(a)[0].data; }) }, 3],
        ['a card without its title cell', { crd: damaged(cards(), (a) => { delete list(a)[1].data.title; }) }, 3],
        ['an extra that is a list', { crd: damaged(cards(), (a) => { list(a)[0].extra = []; }) }, 3],
        ['a cell that is text', { crd: damaged(cards(), (a) => { list(a)[0].data.product_cnt = '12'; }) }, 3],
        ['a value cell without a unit', { crd: damaged(cards(), (a) => { delete list(a)[0].data.title.value.unit; }) }, 3],
        ['a value_str that is a number', { crd: damaged(cards(), (a) => { list(a)[0].data.title.value.value_str = 5; }) }, 3],
        ['a numeric cell value as text', { crd: damaged(cards(), (a) => { list(a)[1].data.score.value.value = '7'; }) }, 3],
        ['a product list that is an object', { crd: damaged(cards(), (a) => { list(a)[0].data.product_list.product_list = {}; }) }, 3],
        ['a product without its id', { crd: damaged(cards(), (a) => { delete list(a)[0].data.product_list.product_list[1].product_id; }) }, 3],
        ['a product id that is not digits', { crd: damaged(cards(), (a) => { list(a)[0].data.product_list.product_list[1].product_id = 'abc'; }) }, 3],
        ['a product name that is a number', { crd: damaged(cards(), (a) => { list(a)[0].data.product_list.product_list[1].product_name = 5; }) }, 3],
        ['a button list that is an object', { crd: damaged(cards(), (a) => { list(a)[0].data.main_button_list.button_list = {}; }) }, 3],
        ['a button url that is a number', { crd: damaged(cards(), (a) => { list(a)[0].data.main_button_list.button_list[0].url = 1; }) }, 3],
    ];
    for (const [what, over, asked] of cases) {
        const fake = fakeTransport(platform(over));
        const r = await go([], fake);
        assert.equal(r.code, 1, what);
        assert.match(r.err, /SCHEMA_MISMATCH/, what);
        assert.equal(r.out, '', `${what}: nothing printed`);
        assert.equal(fake.sent.length, asked, `${what}: ${asked} request(s) asked`);
    }
});

test('search-diagnosis: an empty card list is the platform\'s own "nothing to optimise" (count 0); a cell of an unknown form is named in unread, an action list is read', async () => {
    const empty = await go([], fakeTransport(platform({ crd: damaged(cards(), (a) => { a.data.module_data.search_zone_diagnosis.slice_compass_general_unify_card_value = []; }) })));
    assert.equal(empty.code, 0, empty.err);
    assert.deepEqual([empty.json().count, empty.json().cards], [0, []]);
    const odd = damaged(cards(), (a) => {
        list(a)[1].data.chart_cell = { cell_type: 9, chart: {} };
        list(a)[1].data.action_cell = { cell_type: 60, action_list: [{ action_code: 'go', button_name: '测试按钮', title: '测试', url: 'https://example.invalid/g' }] };
        list(a)[1].data.empty_value = { cell_type: 1, value: { unit: 6, value: 0 } };
    });
    const j = diagnosisCardsOf(odd)[1];
    assert.deepEqual(j.unread, ['chart_cell']);
    assert.deepEqual(j.actions, [{ cell: 'action_cell', code: 'go', name: '测试按钮', title: '测试', url: 'https://example.invalid/g' }]);
    assert.equal(j.fields.empty_value, null, 'unit 6: no value, not 0');
    assert.equal(diagnosisCardsOf(cards())[0].actions, undefined, 'no action cells: no actions key');
    assert.equal(readCard(list(cards())[0], 'x').cardId, 'card_test_1');
    assert.equal(permissionOf(permission()), true);
});

test('search-diagnosis: the platform\'s refusal or a login answer at any step passes through (77 for the login), and --raw keeps the three answers (still checked)', async () => {
    const refused = await go([], fakeTransport(platform({ crd: { st: 100704, msg: '测试：服务器错误' } })));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /PLATFORM_ERROR.*st 100704 — 测试：服务器错误/);
    const login = await go([], fakeTransport(platform({ perm: { st: 10008, msg: '账号未登录' } })));
    assert.equal(login.code, 77);
    const raw = await go(['--raw'], fakeTransport(platform()));
    assert.equal(raw.code, 0, raw.err);
    assert.deepEqual(raw.json().response, { permission: permission(), range: range(), cards: cards() });
    assert.equal(raw.json().cards, undefined);
    const broken = await go(['--raw'], fakeTransport(platform({ crd: damaged(cards(), (a) => { delete list(a)[0].card_id; }) })));
    assert.equal(broken.code, 1, 'the answer is still checked with --raw');
});

test('search-diagnosis: usage errors send nothing and open no transport', async () => {
    const fake = fakeTransport(() => { throw new Error('nothing may be sent'); });
    for (const argv of [['--date', '2026-09-27'], ['--part', 'cards'], ['--limit', '1'], ['--transport', 'browser'], ['--transport', 'page', '--session-file', 'x'], ['extra']]) {
        assert.equal((await go(argv, fake)).code, 2, argv.join(' '));
    }
    assert.deepEqual([fake.sent.length, fake.box.made], [0, 0]);
});

test('search-diagnosis over HTTP: the same three requests through fetch; an empty 200 on the cards is SCHEMA_MISMATCH with no retry', async () => {
    const file = sessionAt(['compass']);
    const answer = (c) => platform()({ url: c.url.href });
    const ok = fakeFetch(answer);
    const a = await runHttpMain(['compass', 'search-diagnosis', '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: cmds } });
    assert.equal(a.code, 0, a.err);
    assert.deepEqual(ok.calls.map((c) => new URL(c.url).pathname), [PERMISSION_PATH, RANGE_PATH, CARDS_PATH]);
    assert.equal(a.json().transport.kind, 'http');
    const half = fakeFetch((c) => (c.url.pathname === CARDS_PATH ? new Response('', { status: 200 }) : answer(c)));
    const b = await runHttpMain(['compass', 'search-diagnosis', '--transport', 'http', '--session-file', file], { fetch: half, extra: { commands: cmds } });
    assert.equal(b.code, 1);
    assert.match(b.err, /SCHEMA_MISMATCH.*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(half.calls.length, 3);
});

test('search-diagnosis: help is a read command\'s — it names the three requests, the permission gate, the window rule, what is not read and what was not verified', () => {
    const h = mod.help;
    assert.match(h.split('\n')[0], /^dy compass search-diagnosis — .* \(read only\)$/);
    assert.match(h, /--transport <t>/);
    assert.match(h, /is_permission/);
    assert.match(h, /data_type=search_operation_diagnosis&path=\/shop\/search\/traffic-analysis/);
    assert.match(h, /source_biz_type 1/);
    assert.match(h, /goofy_callback\) whether to show this section/, 'the experiment check the command does not make is named');
    assert.match(h, /units \(each value cell's unit code/);
    assert.match(h, /configuration gives no window \(no 21 entry with both bounds, no max_date\)/);
    assert.match(h, /Not read: the recommended-product list/);
    assert.match(h, /Not verified: .*HTTP form/);
    assert.equal(Object.hasOwn(mod.options, 'execute'), false);
});
