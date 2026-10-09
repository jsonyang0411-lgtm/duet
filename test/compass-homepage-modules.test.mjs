import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as homepageModules from '../src/commands/compass/homepage-modules.mjs';
import { DEFAULT_SCENE, SCENES, homeScene } from '../src/commands/compass/homepage-modules.mjs';
import { fakeTransport, readMatrix, run } from './compass-analysis-harness.mjs';
import { HOME_GROUPS, HOME_SCENE, HOME_SCENE4, indexConfigAnswer } from './compass-write-harness.mjs';

// `compass homepage-modules` — the 定制首页 dialog's read — against a stand-in platform. Every name is made up; the answer has the shape the one captured answer had
// (the same shape as index_config's, 23 answers in all).

const sceneState = (selected = ['view_traffic', 'view_product', 'view_search'], isDefault = true) => ({ groups: HOME_GROUPS(), selected, isDefault });
const answer = () => JSON.parse(JSON.stringify(indexConfigAnswer(sceneState())));
const commands = { compass: { 'homepage-modules': homepageModules } };
const go = (argv, fake) => run(['compass', 'homepage-modules', ...argv], fake, commands);
const leaf = (a, i) => a.data.index_group_list[0].index_list[i];

readMatrix({
    command: 'homepage-modules', mod: homepageModules, path: '/compass_api/shop/common/homepage/module_list',
    expectedQuery: () => ({ scene_identity: HOME_SCENE }),
    expectedHeaders: { 'x-e2e-platform': 'compass', 'Agw-Js-Conv': 'str' },
    answer,
    extraUsage: [['--scene', ''], ['--scene', 'pc_homepage_card_v5'], ['--scene', 'PC_HOMEPAGE_CARD_V3'], ['--scene', 'constructor'], ['--scene', '__proto__'], ['--scene', 'pc_homepage_card_v3 ']],
    expectResult: (r) => {
        assert.equal(r.scene, HOME_SCENE, 'the captured scene is the default');
        assert.equal(r.isDefault, true);
        assert.equal(r.selectedCodes, 'view_traffic,view_product,view_search');
        assert.deepEqual(r.selected.map((e) => [e.code, e.name, e.type, e.typeName]), [
            ['view_traffic', '测试流量模块', 1, 'fixed'], ['view_product', '测试商品模块', 1, 'fixed'], ['view_search', '测试搜索模块', 0, 'common'],
        ]);
        assert.deepEqual(r.groups.map((g) => [g.code, g.leaf, g.indexes.map((i) => [i.code, i.selected])]), [['card', true, [['view_traffic', true], ['view_product', true], ['view_search', true], ['view_ad', false]]]]);
        assert.deepEqual(r.counts, { groups: 1, indexes: 4, selected: 3, blankPlaceholders: 0 });
    },
    emptyAnswer: () => ({ st: 0, msg: '', data: { index_group_list: [], is_default: true, selected_index_list: [] } }),
    expectEmpty: (r) => { assert.deepEqual(r.counts, { groups: 0, indexes: 0, selected: 0, blankPlaceholders: 0 }); assert.deepEqual(r.selected, []); },
    breakers: {
        'is_default missing': (a) => { delete a.data.is_default; },
        'the group list missing': (a) => { delete a.data.index_group_list; },
        'the selected list an object': (a) => { a.data.selected_index_list = {}; },
        'a module code that is a number': (a) => { leaf(a, 0).index_code = 7; },
        'a module code twice': (a) => { leaf(a, 3).index_code = 'view_search'; },
        'a selected module no group offers': (a) => { a.data.selected_index_list[0].index_code = 'ghost'; },
        'a selected module that differs from its group entry': (a) => { a.data.selected_index_list[1].index_type = 0; },
        'a flag that disagrees with the selected list': (a) => { leaf(a, 3).is_selected = true; },
        'a module type as text': (a) => { leaf(a, 0).index_type = '1'; },
    },
    rawBreak: (a) => { a.data.selected_index_list = {}; },
});

test('homepage-modules: --scene takes the two scenes the page\'s code derives and nothing else; v4 goes into the request as given; the default is the captured v3', async () => {
    assert.deepEqual([...SCENES], ['pc_homepage_card_v3', 'pc_homepage_card_v4']);
    assert.equal(DEFAULT_SCENE, 'pc_homepage_card_v3');
    assert.equal(homeScene(undefined), 'pc_homepage_card_v3');
    assert.equal(homeScene('pc_homepage_card_v4'), 'pc_homepage_card_v4');
    for (const bad of ['', 'v3', 'pc_homepage_card_v5', 'constructor', 'toString', null, 3]) assert.throws(() => homeScene(bad), /--scene must be pc_homepage_card_v3/, String(bad));
    const fake = fakeTransport((req) => indexConfigAnswer(new URL(req.url).searchParams.get('scene_identity') === HOME_SCENE4 ? sceneState(['view_product', 'view_traffic'], false) : sceneState()));
    const v3 = await go([], fake);
    const v4 = await go(['--scene', 'pc_homepage_card_v4'], fake);
    assert.equal(v3.json().scene, HOME_SCENE);
    assert.equal(v4.json().scene, HOME_SCENE4);
    assert.equal(v4.json().selectedCodes, 'view_product,view_traffic');
    assert.equal(v4.json().isDefault, false);
    assert.deepEqual(fake.sent.map((q) => Object.fromEntries(new URL(q.url).searchParams)), [{ scene_identity: HOME_SCENE }, { scene_identity: HOME_SCENE4 }]);
});

test('homepage-modules: help is a read command\'s — it names the page\'s request, both scenes, the order and what was not verified', () => {
    const h = homepageModules.help;
    assert.match(h.split('\n')[0], /^dy compass homepage-modules — .* \(read only\)$/);
    assert.match(h, /GET \/compass_api\/shop\/common\/homepage\/module_list\?scene_identity=/);
    assert.match(h, /pc_homepage_card_v3/);
    assert.match(h, /pc_homepage_card_v4/);
    assert.match(h, /Not verified/);
    assert.match(h, /One capture only/);
    assert.equal(Object.hasOwn(homepageModules.options, 'execute'), false);
});
