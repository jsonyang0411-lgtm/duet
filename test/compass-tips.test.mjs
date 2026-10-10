import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as aftersalesTips from '../src/commands/compass/aftersales-tips.mjs';
import * as customerTips from '../src/commands/compass/customer-tips.mjs';
import { tipsOf } from '../src/commands/compass/tips-common.mjs';
import { fakeTransport, readMatrix, run } from './compass-analysis-harness.mjs';
import { WINDOW_USUAL, windowCaseTests } from './compass-window-cases.mjs';

// `compass aftersales-tips | customer-tips` (CP-12) against a stand-in platform. Every text here is made up; the shape is the one the 2026-09-28 page captures showed. The test clock is
// 2026-09-29 10:00 Beijing time: the last 30 days are 2026-08-30 … 2026-09-28.

const COMMANDS = { compass: { 'aftersales-tips': aftersalesTips, 'customer-tips': customerTips } };
const APP = [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']];
// aftersales-tips and customer-tips read the date picker of their page first (src/commands/compass/picker-window.mjs): their result's window carries latestDate / endsYesterday / from besides dateType,
// dateTypeName, begin and end (WINDOW_USUAL of compass-window-cases.mjs)
const AFTERSALES_PICKER = { biz: 'shop_promise_after_sale_analysis', path: '/shop/service/aftersales-analysis' };
const CUSTOMER_PICKER = { biz: 'shop_promise_customer_analysis', path: '/shop/service/customer-analysis' };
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

for (const [command, mod, extraQuery, picker, pickerLabel] of [
    ['aftersales-tips', aftersalesTips, { biz_id: '21410', refund_type: '2', refund_only_type: '1' }, AFTERSALES_PICKER, '罗盘售后分析智能提示'],
    ['customer-tips', customerTips, { biz_id: '21210' }, CUSTOMER_PICKER, '罗盘客服分析智能提示'],
]) {
    readMatrix({
        command, mod, path: mod.PATH, window: 'last30', picker, pickerLabel, expectedQuery: () => ({ ...RANGE, ...extraQuery }), answer: answer(3),
        emptyAnswer: () => ({ st: 0, msg: '', data: [] }), expectEmpty: (res) => assert.deepEqual(res.tips, []),
        expectResult: (res) => {
            assert.deepEqual(Object.keys(res).filter((k) => !['site', 'command', 'transport'].includes(k)), ['window', 'tips']);
            assert.deepEqual(res.window, WINDOW_USUAL);
            assert.deepEqual(res.tips, expected(3));
            const text = JSON.stringify(res);
            for (const word of ['example.invalid', 'template_id', 'tracing', '"item"']) assert.equal(text.includes(word), false, `${word} is not projected`);
        },
        breakers: breakers(), extraUsage: [['--biz-id', '1'], ['--window', '7'], ['--refund-type', '1']],
    });

    test(`${command}: the request carries the page's two app headers and only the page's own selection`, async () => {
        const fake = fakeTransport(answer(1), { picker: Boolean(picker) }); // a command that reads its page's date picker first has that read answered; it is not one of fake.sent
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
    const r = await run(['compass', 'customer-tips', '--raw'], fakeTransport(() => a, { picker: true }), COMMANDS); // customer-tips reads its page's date picker first: the fake answers that read
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().response, a);
    assert.match(JSON.stringify(r.json().response), /example\.invalid/);
});

// ---- aftersales-tips and customer-tips read their page's date picker first ---------------------------------------------------------------------------------------------------
// The 售后分析 page asks data_range_v2 (data_type shop_promise_after_sale_analysis, path /shop/service/aftersales-analysis) at record 70 of the capture aftersales.json, before get_tips_and_tools at 92; the
// tips section reads the window from the page's one picker (async/6186.119a7388.js: commonParams + biz_id 21410 + the selectors - promise-common.mjs has the evidence). At 02:38 on 2026-10-10 this command,
// which sent the 30 days ending "yesterday" by the clock, was refused: st 100008 「日期校验失败」. The 客服分析 page does the same with data_type shop_promise_customer_analysis and path
// /shop/service/customer-analysis (customer.json: the configuration at record 77, get_tips_and_tools at 86; async/shop_customerServiceAnalysis.*.js @80102: biz_id 21210 + commonParams); customer-tips was
// refused in the same way.
const TIPS_BEFORE = 'begin_date=2026%2F08%2F30+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=23&activity_id=';
windowCaseTests([
    {
        command: 'aftersales-tips', mod: aftersalesTips, argv: [], picker: AFTERSALES_PICKER, label: '罗盘售后分析智能提示', headers: APP, path: aftersalesTips.PATH,
        before: `https://compass.jinritemai.com/compass_api/shop/promise/after_sale_analysis/get_tips_and_tools?${TIPS_BEFORE}&biz_id=21410&refund_type=2&refund_only_type=1`, answer: answer(3),
    },
    {
        command: 'customer-tips', mod: customerTips, argv: [], picker: CUSTOMER_PICKER, label: '罗盘客服分析智能提示', headers: APP, path: customerTips.PATH,
        before: `https://compass.jinritemai.com/compass_api/shop/promise/customer_analysis/get_tips_and_tools?biz_id=21210&${TIPS_BEFORE}`, answer: answer(3),
    },
]);
