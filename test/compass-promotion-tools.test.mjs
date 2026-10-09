import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as promotionTools from '../src/commands/compass/promotion-tools.mjs';
import { damaged, fakeTransport, headerOf, query, readMatrix, run } from './compass-analysis-harness.mjs';

// 罗盘 营销工具推荐 (promotion-tools): the tools the platform recommends, by group. Every text is made up; the shape is the one the 2026-09-28 capture of recommend_tool_list showed.

const COMMANDS = { compass: { 'promotion-tools': promotionTools } };
let n = 0;
const tool = (id, { button = '去设置' } = {}) => { n += 1; return { button_text: button, course_link: `https://example.invalid/course/${n}?trace=${n}`, desc: `描述${n}`, icon_link: `https://example.invalid/i${n}.png`, id, name: `工具${n}`, tool_link: `https://example.invalid/tool?type=${n}` }; };
const DATA = { strategy: [
    { group_name: '分组甲', tool_list: [tool('tool_one'), tool('tool_two', { button: '了解更多' }), tool('tool_three')] },
    { group_name: '分组乙', tool_list: [tool('tool_four'), tool('tool_five')] },
    { group_name: '分组丙', tool_list: [tool('tool_six')] },
] };
const answer = () => ({ BaseResp: { StatusCode: 0, StatusMessage: '' }, st: 0, msg: '', data: JSON.parse(JSON.stringify(DATA)) });

readMatrix({
    command: 'promotion-tools', mod: promotionTools, path: '/compass_api/shop/promotion/tool_analysis/recommend_tool_list', expectedQuery: () => ({}),
    expectedHeaders: { 'x-e2e-platform': 'compass', 'Agw-Js-Conv': 'str' },
    answer,
    expectResult: (r) => {
        assert.equal(r.window, undefined, 'no window');
        assert.deepEqual(r.groups.map((g) => [g.group, g.tools.length]), [['分组甲', 3], ['分组乙', 2], ['分组丙', 1]]);
        const flat = DATA.strategy.flatMap((g) => g.tool_list);
        assert.deepEqual(r.groups.flatMap((g) => g.tools), flat.map((t) => ({ id: t.id, name: t.name, description: t.desc, buttonText: t.button_text, link: t.tool_link })));
        assert.doesNotMatch(JSON.stringify(r), /course|trace=|icon|\.png/, 'the help link (tracking parameters) and the icon are not projected');
    },
    breakers: {
        'BaseResp missing': (a) => { delete a.BaseResp; },
        'BaseResp.StatusCode not 0': (a) => { a.BaseResp.StatusCode = 5; },
        'strategy missing': (a) => { delete a.data.strategy; },
        'strategy an object': (a) => { a.data.strategy = {}; },
        'a group that is null': (a) => { a.data.strategy[0] = null; },
        'a group without group_name': (a) => { delete a.data.strategy[0].group_name; },
        'a group with an empty group_name': (a) => { a.data.strategy[0].group_name = ''; },
        'tool_list missing': (a) => { delete a.data.strategy[0].tool_list; },
        'tool_list an object': (a) => { a.data.strategy[0].tool_list = {}; },
        'a tool that is null': (a) => { a.data.strategy[0].tool_list[0] = null; },
        'a tool without id': (a) => { delete a.data.strategy[0].tool_list[0].id; },
        'a tool with a numeric id': (a) => { a.data.strategy[0].tool_list[0].id = 5; },
        'a tool listed twice': (a) => { a.data.strategy[1].tool_list[0].id = 'tool_one'; },
        'a tool without name': (a) => { delete a.data.strategy[0].tool_list[0].name; },
        'a tool without desc': (a) => { delete a.data.strategy[0].tool_list[0].desc; },
        'a tool without button_text': (a) => { delete a.data.strategy[0].tool_list[0].button_text; },
        'a tool without tool_link': (a) => { delete a.data.strategy[0].tool_list[0].tool_link; },
        'a tool with an empty tool_link': (a) => { a.data.strategy[0].tool_list[0].tool_link = ''; },
    },
});

test('promotion-tools: an empty recommendation list (or a group with no tool) is a list, not an error; the platform\'s group and tool order is kept', async () => {
    const none = damaged(answer(), (a) => { a.data.strategy = []; });
    const r = await run(['compass', 'promotion-tools'], fakeTransport(() => none), COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().groups, []);
    const bare = damaged(answer(), (a) => { a.data.strategy[2].tool_list = []; });
    const b = await run(['compass', 'promotion-tools'], fakeTransport(() => bare), COMMANDS);
    assert.deepEqual(b.json().groups.map((g) => g.tools.length), [3, 2, 0]);
});

test('promotion-tools: the request has no query at all and carries both app headers; there is no option that changes it', async () => {
    const fake = fakeTransport(() => answer());
    const r = await run(['compass', 'promotion-tools'], fake, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(query(fake.sent[0]), {});
    assert.equal(headerOf(fake.sent[0], 'x-e2e-platform'), 'compass');
    assert.equal(headerOf(fake.sent[0], 'agw-js-conv'), 'str');
    for (const argv of [['--group', 'x'], ['--tool', 'x'], ['--execute']]) {
        const bad = await run(['compass', 'promotion-tools', ...argv], fakeTransport(() => { throw new Error('nothing may be sent'); }), COMMANDS);
        assert.equal(bad.code, 2, argv.join(' '));
    }
});

test('promotion-tools: the fixture tells its fields apart, and both button texts occur', () => {
    const tools = DATA.strategy.flatMap((g) => g.tool_list);
    for (const f of ['id', 'name', 'desc', 'tool_link', 'course_link']) assert.equal(new Set(tools.map((t) => t[f])).size, tools.length, f);
    assert.deepEqual([...new Set(tools.map((t) => t.button_text))].sort(), ['了解更多', '去设置']);
});

test('promotion-tools: help says it recommends only, names what is left out and what was not verified', () => {
    const h = promotionTools.help;
    assert.match(h.split('\n')[0], /^dy compass promotion-tools — .* \(read only\)$/);
    assert.match(h, /nothing is opened, enabled or started/);
    assert.match(h, /Not verified/);
});
