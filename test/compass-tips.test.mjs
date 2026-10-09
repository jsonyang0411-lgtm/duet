import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as aftersalesTips from '../src/commands/compass/aftersales-tips.mjs';
import * as customerTips from '../src/commands/compass/customer-tips.mjs';
import { tipsOf } from '../src/commands/compass/tips-common.mjs';
import { fakeTransport, readMatrix, run } from './compass-analysis-harness.mjs';

// `compass aftersales-tips | customer-tips` (CP-12) against a stand-in platform. Every text here is made up; the shape is the one the 2026-09-28 page captures showed. The test clock is
// 2026-09-29 10:00 Beijing time: the last 30 days are 2026-08-30 … 2026-09-28.

const COMMANDS = { compass: { 'aftersales-tips': aftersalesTips, 'customer-tips': customerTips } };
const APP = [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']];
const WINDOW = { dateType: '23', dateTypeName: '近30天', begin: '2026-08-30', end: '2026-09-28' };
const RANGE = { date_type: '23', end_date: '2026/09/28 00:00:00', begin_date: '2026/08/30 00:00:00', activity_id: '' };

const text = (content) => ({ content, text_protocol: 0, tracing_data: `{"t":"${content}"}` });
const item = (k, over = {}) => ({
    body: {
        title: { buttons: [], element_code: '', element_deck: {}, element_type: 'title', text: [text(`测试标题${k}`)] },
        tags: { buttons: [], element_code: '', element_type: 'tags', tags: [{ tag_code: '', tag_name: `测试标签${k}` }] },
        desc: { buttons: [], element_code: '', element_type: 'desc', text: [text(`测试建议${k}：数字上升5%，下降3%`)] },
        action: { buttons: [{ code: '', title: `测试按钮${k}`, tracing_data: '{}', url: `https://example.invalid/tool${k}?template_id=${k}` }], element_code: '', element_type: 'action' },
        ...over,
    },
    tracing_data: '{"item":1}',
});
const answer = (n = 3) => () => ({ st: 0, msg: '', data: Array.from({ length: n }, (_, i) => item(i + 1)) });
const at = (i, fn) => (a) => fn(a.data[i].body, a.data[i]);

const breakers = () => ({
    'data an object': (a) => { a.data = {}; },
    'an item that is a string': (a) => { a.data[0] = 'x'; },
    'an item that is null': (a) => { a.data[0] = null; },
    'body missing': at(0, (b, it) => { delete it.body; }),
    'title missing': at(0, (b) => { delete b.title; }),
    'title.text missing': at(0, (b) => { delete b.title.text; }),
    'title.text an object': at(0, (b) => { b.title.text = {}; }),
    'a title text that is a string': at(0, (b) => { b.title.text[0] = 'x'; }),
    'a title content missing': at(0, (b) => { delete b.title.text[0].content; }),
    'a title content a number': at(0, (b) => { b.title.text[0].content = 5; }),
    'a text_protocol in text': at(0, (b) => { b.title.text[0].text_protocol = '0'; }),
    'desc missing': at(0, (b) => { delete b.desc; }),
    'desc.text missing': at(0, (b) => { delete b.desc.text; }),
    'a desc content missing': at(0, (b) => { delete b.desc.text[0].content; }),
    'tags missing': at(0, (b) => { delete b.tags; }),
    'tags.tags missing': at(0, (b) => { delete b.tags.tags; }),
    'tags.tags an object': at(0, (b) => { b.tags.tags = {}; }),
    'a tag that is a string': at(0, (b) => { b.tags.tags[0] = 'x'; }),
    'a tag without tag_name': at(0, (b) => { delete b.tags.tags[0].tag_name; }),
    'action missing': at(0, (b) => { delete b.action; }),
    'action.buttons missing': at(0, (b) => { delete b.action.buttons; }),
    'action.buttons an object': at(0, (b) => { b.action.buttons = {}; }),
    'a button that is a string': at(0, (b) => { b.action.buttons[0] = 'x'; }),
    'a button without a title': at(0, (b) => { delete b.action.buttons[0].title; }),
});

const expected = (n = 3) => Array.from({ length: n }, (_, i) => ({
    title: `测试标题${i + 1}`, tags: [`测试标签${i + 1}`], text: `测试建议${i + 1}：数字上升5%，下降3%`, actions: [{ title: `测试按钮${i + 1}` }],
}));

for (const [command, mod, extraQuery] of [
    ['aftersales-tips', aftersalesTips, { biz_id: '21410', refund_type: '2', refund_only_type: '1' }],
    ['customer-tips', customerTips, { biz_id: '21210' }],
]) {
    readMatrix({
        command, mod, path: mod.PATH, expectedQuery: () => ({ ...RANGE, ...extraQuery }), answer: answer(3),
        emptyAnswer: () => ({ st: 0, msg: '', data: [] }), expectEmpty: (res) => assert.deepEqual(res.tips, []),
        expectResult: (res) => {
            assert.deepEqual(Object.keys(res).filter((k) => !['site', 'command', 'transport'].includes(k)), ['window', 'tips']);
            assert.deepEqual(res.window, WINDOW);
            assert.deepEqual(res.tips, expected(3));
            const text = JSON.stringify(res);
            for (const word of ['example.invalid', 'template_id', 'tracing', '"item"']) assert.equal(text.includes(word), false, `${word} is not projected`);
        },
        breakers: breakers(), extraUsage: [['--biz-id', '1'], ['--window', '7'], ['--refund-type', '1']],
    });

    test(`${command}: the request carries the page's two app headers and only the page's own selection`, async () => {
        const fake = fakeTransport(answer(1));
        const r = await run(['compass', command], fake, COMMANDS);
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(fake.sent.map((q) => q.headers), [APP]);
        assert.match(mod.help.split('\n')[0], new RegExp(`^dy compass ${command} — .* \\(read only\\)$`));
        assert.doesNotMatch(mod.help, /--execute/);
        assert.match(mod.help, /Not verified/);
    });
}

test('tips: several texts of one block are joined in order; a block with no text is null; several tags and buttons are all listed; an unknown key beside them is ignored', () => {
    const it = item(1);
    it.body.title.text = [text('前'), text('后')];
    it.body.desc.text = [];
    it.body.tags.tags.push({ tag_code: 'x', tag_name: '第二标签' });
    it.body.action.buttons.push({ code: '', title: '第二按钮', url: 'https://example.invalid/2', tracing_data: '{}' });
    it.body.extra_block = { anything: 1 };
    const tips = tipsOf({ st: 0, msg: '', data: [it] }, 'x');
    assert.deepEqual(tips, [{ title: '前后', tags: ['测试标签1', '第二标签'], text: null, actions: [{ title: '测试按钮1' }, { title: '第二按钮' }] }]);
});

test('tips: the tools\' links and analytics strings are not part of the projection (they stay in --raw, which is the platform\'s answer untouched)', async () => {
    const a = answer(2)();
    const r = await run(['compass', 'customer-tips', '--raw'], fakeTransport(() => a), COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().response, a);
    assert.match(JSON.stringify(r.json().response), /example\.invalid/);
});
