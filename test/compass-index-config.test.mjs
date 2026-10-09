import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as indexConfig from '../src/commands/compass/index-config.mjs';
import { INDEX_TYPES, configOf, parseCodeList, sceneOption } from '../src/commands/compass/metrics-config-common.mjs';
import { damaged, fakeTransport, readMatrix, run } from './compass-analysis-harness.mjs';
import { FIXTURE_GROUPS, NESTED_GROUPS, SCENE, SCENE2, indexConfigAnswer } from './compass-write-harness.mjs';

// `compass index-config` — the 指标配置 drawer's read — against a stand-in platform. Nothing here is a platform value: every name is made up, every field of every index its
// own value, and the answer has the shape 23 captured answers had.

const scene = () => ({ groups: FIXTURE_GROUPS(), selected: ['show_cnt', 'pay_amt', 'drop_idx', 'pay_cnt'], isDefault: true });
const answer = () => JSON.parse(JSON.stringify(indexConfigAnswer(scene())));
const nested = () => JSON.parse(JSON.stringify(indexConfigAnswer({ groups: NESTED_GROUPS(), selected: ['gmv_b', 'ref_c'], isDefault: false })));
const commands = { compass: { 'index-config': indexConfig } };
const go = (argv, fake) => run(['compass', 'index-config', ...argv], fake, commands);
const ARGV = ['--scene', SCENE];
const leaf = (a, gi, ii) => a.data.index_group_list[gi].index_list[ii];

readMatrix({
    command: 'index-config', mod: indexConfig, path: '/compass_api/config_center/shop/index_config', argv: ARGV,
    expectedQuery: () => ({ scene_identity: SCENE }),
    expectedHeaders: { 'Agw-Js-Conv': 'str' },
    answer,
    extraUsage: [['--scene', ''], ['--scene', 'x'], ['--scene', 'Bad-Scene'], ['--scene', 'UPPER'], ['--scene', '1abc'], ['--scene', '_abc'], ['--scene', 'a'.repeat(81)], ['--scene', 'a b c'], ['--scene', SCENE, '--scene2', 'x']],
    expectResult: (r) => {
        assert.equal(r.scene, SCENE);
        assert.equal(r.isDefault, true);
        assert.equal(r.selectedCodes, 'show_cnt,pay_amt,drop_idx,pay_cnt', 'the selection in the page\'s display order, not the groups\' order');
        assert.deepEqual(r.selected.map((e) => e.code), ['show_cnt', 'pay_amt', 'drop_idx', 'pay_cnt']);
        assert.deepEqual(r.selected[0], { code: 'show_cnt', name: '测试曝光数', type: 0, typeName: 'common', unit: 'number', tips: null });
        assert.deepEqual(r.selected[1], { code: 'pay_amt', name: '测试成交额', type: 1, typeName: 'fixed', unit: 'price', tips: '测试提示A' });
        assert.deepEqual(r.selected[2], { code: 'drop_idx', name: '测试固定指标', type: 4, typeName: 'fixed-disable-drop', unit: null, tips: null }, 'an empty unit is null, not ""');
        assert.deepEqual(r.groups.map((g) => [g.code, g.name, g.leaf, g.indexes.map((i) => [i.code, i.selected])]), [
            ['trade', '测试交易', true, [['pay_amt', true], ['pay_cnt', true], ['pay_rate', false]]],
            ['flow', '测试流量', true, [['show_cnt', true], ['click_cnt', false], ['drop_idx', true]]],
        ], 'the blank placeholder is not an index');
        assert.deepEqual(r.counts, { groups: 2, indexes: 6, selected: 4, blankPlaceholders: 1 });
    },
    emptyAnswer: () => ({ st: 0, msg: '', data: { index_group_list: [], is_default: true, selected_index_list: [] } }),
    expectEmpty: (r) => { assert.deepEqual(r.counts, { groups: 0, indexes: 0, selected: 0, blankPlaceholders: 0 }); assert.equal(r.selectedCodes, ''); assert.deepEqual(r.groups, []); },
    breakers: {
        'is_default missing': (a) => { delete a.data.is_default; },
        'is_default text': (a) => { a.data.is_default = 'true'; },
        'the group list missing': (a) => { delete a.data.index_group_list; },
        'the group list an object': (a) => { a.data.index_group_list = {}; },
        'a group that is null': (a) => { a.data.index_group_list[0] = null; },
        'a group without its code': (a) => { delete a.data.index_group_list[0].group_code; },
        'a group with an empty code': (a) => { a.data.index_group_list[0].group_code = ''; },
        'a group name that is a number': (a) => { a.data.index_group_list[0].group_name = 1; },
        'a group hover missing': (a) => { delete a.data.index_group_list[0].group_hover; },
        'a group is_leaf as text': (a) => { a.data.index_group_list[0].is_leaf = 'true'; },
        'a group index_list missing': (a) => { delete a.data.index_group_list[0].index_list; },
        'a group index_group_list missing': (a) => { delete a.data.index_group_list[0].index_group_list; },
        'a leaf group that holds a subgroup': (a) => { a.data.index_group_list[0].index_group_list = [JSON.parse(JSON.stringify(a.data.index_group_list[1]))]; },
        'a leaf group that holds an empty subgroup': (a) => { a.data.index_group_list[0].index_group_list = [{ group_code: 'sub', group_name: '', group_hover: '', is_leaf: true, index_list: [], index_group_list: [] }]; },
        'a parent group that holds indexes': (a) => { a.data.index_group_list[0].is_leaf = false; },
        'an index that is a string': (a) => { a.data.index_group_list[0].index_list[0] = 'pay_amt'; },
        'an index code that is a number': (a) => { leaf(a, 0, 0).index_code = 7; },
        'an index code missing': (a) => { delete leaf(a, 0, 0).index_code; },
        'an index code twice': (a) => { leaf(a, 1, 0).index_code = 'pay_amt'; },
        'an UNSELECTED index code twice': (a) => { leaf(a, 1, 1).index_code = 'pay_rate'; },
        'an index name missing': (a) => { delete leaf(a, 0, 1).index_name; },
        'an index tips as a number': (a) => { leaf(a, 0, 1).index_tips = 3; },
        'an index type as text': (a) => { leaf(a, 0, 1).index_type = '0'; },
        'an index type with a fraction': (a) => { leaf(a, 0, 1).index_type = 0.5; },
        'an index unit as a number': (a) => { leaf(a, 0, 1).index_unit = 5; },
        'an index unit missing': (a) => { delete leaf(a, 0, 1).index_unit; },
        'an index is_selected as text': (a) => { leaf(a, 0, 1).is_selected = 'true'; },
        'a blank entry that has a name': (a) => { leaf(a, 1, 3).index_name = '测试'; },
        'a blank entry that is selected': (a) => { leaf(a, 1, 3).is_selected = true; },
        'the selected list missing': (a) => { delete a.data.selected_index_list; },
        'the selected list an object': (a) => { a.data.selected_index_list = {}; },
        'a selected entry that is null': (a) => { a.data.selected_index_list[0] = null; },
        'a selected entry that is blank': (a) => { a.data.selected_index_list[0] = leaf(a, 1, 3); },
        'a selected code twice': (a) => { a.data.selected_index_list[1] = JSON.parse(JSON.stringify(a.data.selected_index_list[0])); },
        'a selected code listed twice (appended)': (a) => { a.data.selected_index_list.push(JSON.parse(JSON.stringify(a.data.selected_index_list[0]))); },
        'the blank entry appended to the selected list': (a) => { a.data.selected_index_list.push(JSON.parse(JSON.stringify(leaf(a, 1, 3)))); },
        'a selected code no group offers': (a) => { a.data.selected_index_list[0].index_code = 'ghost'; },
        'a selected entry whose name differs from its group entry': (a) => { a.data.selected_index_list[0].index_name = '另一个名字'; },
        'a selected entry whose type differs': (a) => { a.data.selected_index_list[0].index_type = 0 === a.data.selected_index_list[0].index_type ? 1 : 0; },
        'a selected entry whose unit differs': (a) => { a.data.selected_index_list[0].index_unit = 'ratio'; },
        'a selected entry whose tips differ': (a) => { a.data.selected_index_list[0].index_tips = '别的提示'; },
        'a selected entry that says it is not selected': (a) => { a.data.selected_index_list[0].is_selected = false; },
        'an index flagged selected that the list lacks': (a) => { leaf(a, 0, 2).is_selected = true; },
        'an index in the list whose group entry says not selected': (a) => { leaf(a, 0, 0).is_selected = false; },
    },
    rawBreak: (a) => { a.data.selected_index_list = {}; },
});

test('index-config: the groups may nest (the home page\'s scene) — parents hold subgroups, leaves hold indexes, group codes may repeat; the projection keeps the tree and is_default false', async () => {
    const r = await go(['--scene', SCENE2], fakeTransport(() => nested()));
    assert.equal(r.code, 0, r.err);
    const j = r.json();
    assert.equal(j.scene, SCENE2);
    assert.equal(j.isDefault, false);
    assert.deepEqual(j.groups.map((g) => [g.code, g.leaf, g.indexes.length, g.groups.map((s) => [s.code, s.leaf, s.indexes.map((i) => i.code)])]), [
        ['trade_index', false, 0, [['all', true, ['gmv_a', 'gmv_b']]]],
        ['all', true, 1, []],
    ], 'the code "all" is used twice and that is an answer the page itself gave');
    assert.equal(j.selectedCodes, 'gmv_b,ref_c');
    assert.deepEqual(j.counts, { groups: 3, indexes: 3, selected: 2, blankPlaceholders: 0 });
});

test('index-config: each violation says what is wrong — the message names the field, the code or the rule, so a changed answer can be told from another', async () => {
    const say = async (mut, re) => {
        const r = await go(ARGV, fakeTransport(() => damaged(answer(), mut)));
        assert.equal(r.code, 1, String(re));
        assert.match(r.err, re);
    };
    await say((a) => { leaf(a, 1, 1).index_code = 'pay_rate'; }, /the index code pay_rate occurs twice in the groups/);
    await say((a) => { a.data.index_group_list[0].index_group_list = [{ group_code: 'sub', group_name: '', group_hover: '', is_leaf: true, index_list: [], index_group_list: [] }]; }, /is a leaf group but holds subgroups/);
    await say((a) => { a.data.index_group_list[0].is_leaf = false; }, /is not a leaf group but holds indexes/);
    await say((a) => { a.data.selected_index_list.push(JSON.parse(JSON.stringify(a.data.selected_index_list[0]))); }, /selected_index_list names show_cnt twice/);
    await say((a) => { a.data.selected_index_list.push(JSON.parse(JSON.stringify(leaf(a, 1, 3)))); }, /selected_index_list\[4\] is a blank entry/);
    await say((a) => { a.data.selected_index_list[0].index_code = 'ghost'; }, /selected_index_list names ghost, which no group offers/);
    await say((a) => { a.data.selected_index_list[0].index_name = '别名'; }, /selected_index_list and the groups disagree about show_cnt/);
    await say((a) => { leaf(a, 0, 2).is_selected = true; }, /is_selected of pay_rate disagrees with selected_index_list/);
    await say((a) => { leaf(a, 1, 3).index_name = '测试'; }, /has no code but has a name or is selected/);
    // nested too deeply: a chain of 7 parents
    await say((a) => { let g = a.data.index_group_list[0]; for (let i = 0; i < 7; i += 1) { const child = { group_code: `d${i}`, group_name: '', group_hover: '', is_leaf: false, index_list: [], index_group_list: [] }; g.index_group_list = [child]; g.is_leaf = false; g.index_list = []; g = child; } }, /nested deeper than 6 levels/);
});

test('index-config: a type outside the page\'s enum keeps its number with a null name; the enum is the page\'s (0 common, 1 fixed, 2 check-support-cancel, 4 fixed-disable-drop), own keys only', async () => {
    const a = answer();
    leaf(a, 0, 1).index_type = 7;
    a.data.selected_index_list.find((e) => e.index_code === 'pay_cnt').index_type = 7;
    const r = await go(ARGV, fakeTransport(() => a));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().selected.find((e) => e.code === 'pay_cnt'), { code: 'pay_cnt', name: '测试成交件数', type: 7, typeName: null, unit: 'number', tips: null });
    assert.deepEqual(INDEX_TYPES, { 0: 'common', 1: 'fixed', 2: 'check-support-cancel', 4: 'fixed-disable-drop' });
    for (const key of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) assert.equal(Object.hasOwn(INDEX_TYPES, key), false, key);
});

test('index-config: the scene goes into the request as given and is the only query field; an answer for one scene is never read as another\'s', async () => {
    const fake = fakeTransport((req) => (new URL(req.url).searchParams.get('scene_identity') === SCENE2 ? nested() : answer()));
    const a = await go(['--scene', SCENE], fake);
    const b = await go(['--scene', SCENE2], fake);
    assert.equal(a.json().selectedCodes, 'show_cnt,pay_amt,drop_idx,pay_cnt');
    assert.equal(b.json().selectedCodes, 'gmv_b,ref_c');
    assert.deepEqual(fake.sent.map((q) => Object.fromEntries(new URL(q.url).searchParams)), [{ scene_identity: SCENE }, { scene_identity: SCENE2 }]);
    assert.equal(fake.sent.every((q) => q.headers.length === 1 && q.headers[0][0] === 'Agw-Js-Conv' && q.headers[0][1] === 'str'), true, 'Agw-Js-Conv alone: every captured request of the endpoint carries it, x-e2e-platform only some');
});

test('configOf / parseCodeList / sceneOption: the pure pieces', () => {
    const cfg = configOf(answer(), 'x');
    assert.deepEqual([...cfg.leaves.keys()].sort(), ['click_cnt', 'drop_idx', 'pay_amt', 'pay_cnt', 'pay_rate', 'show_cnt']);
    assert.equal(cfg.blanks, 1);
    assert.deepEqual(parseCodeList('a,b_2,c', 'indexes'), ['a', 'b_2', 'c']);
    for (const bad of ['', 'a,', ',a', 'a,,b', 'a, b', ' a', 'A', '1a', 'a-b', 'a,a', 'a'.repeat(81), 'a;b']) assert.throws(() => parseCodeList(bad, 'indexes'), /--indexes/, JSON.stringify(bad));
    assert.throws(() => parseCodeList(undefined, 'indexes'), /needs at least one/);
    assert.throws(() => parseCodeList(Array.from({ length: 201 }, (_, i) => `c${i}`).join(','), 'indexes'), /at most 200/);
    assert.equal(sceneOption('pc_homepage_card_v3'), 'pc_homepage_card_v3');
    for (const bad of [undefined, '', 'ab', 'Ab_c', '_abc', 'a-bc', 'abc def', `a${'b'.repeat(80)}`]) assert.throws(() => sceneOption(bad), /--scene/, String(bad));
});

test('index-config: help is a read command\'s — it names the page\'s request, the seen scenes, the order and what was not verified', () => {
    const h = indexConfig.help;
    assert.match(h.split('\n')[0], /^dy compass index-config — .* \(read only\)$/);
    assert.match(h, /GET \/compass_api\/config_center\/shop\/index_config\?scene_identity=/);
    assert.match(h, /homepage_shop_trade_overview_v3/);
    assert.match(h, /order of selected is part of the state/);
    assert.match(h, /Not verified/);
    assert.equal(Object.hasOwn(indexConfig.options, 'execute'), false);
    assert.equal(Object.hasOwn(indexConfig.options, 'scene'), true);
});

test('index-config: a change in the answer that damaged() leaves alone is still caught — the fixture tells its fields apart', () => {
    const a = answer();
    const names = a.data.index_group_list.flatMap((g) => g.index_list.filter((i) => i.index_code !== '').map((i) => i.index_name));
    assert.equal(new Set(names).size, names.length, 'every index has its own name');
    const codes = a.data.index_group_list.flatMap((g) => g.index_list.map((i) => i.index_code));
    assert.equal(new Set(codes).size, codes.length);
    assert.notDeepEqual(a.data.selected_index_list.map((e) => e.index_code), a.data.index_group_list.flatMap((g) => g.index_list.filter((i) => i.is_selected).map((i) => i.index_code)), 'the selected order is not the groups\' order');
    assert.deepEqual(damaged(a, () => {}), a);
});
