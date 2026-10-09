import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as marketingTools from '../src/commands/fxg/marketing-tools.mjs';
import * as marketingData from '../src/commands/fxg/marketing-data.mjs';
import * as marketingPrecisionTemplates from '../src/commands/fxg/marketing-precision-templates.mjs';
import * as marketingMoneyoff from '../src/commands/fxg/marketing-moneyoff.mjs';
import * as marketingMultiDeduction from '../src/commands/fxg/marketing-multi-deduction.mjs';
import * as marketingProductActivities from '../src/commands/fxg/marketing-product-activities.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';

// Every value below is made up: ids, names, amounts and counts are invented and mean nothing.

const COMMANDS = {
    fxg: {
        'marketing-tools': marketingTools,
        'marketing-data': marketingData,
        'marketing-precision-templates': marketingPrecisionTemplates,
        'marketing-moneyoff': marketingMoneyoff,
        'marketing-multi-deduction': marketingMultiDeduction,
        'marketing-product-activities': marketingProductActivities,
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
const queryOf = (req) => Object.fromEntries(new URL(req.url).searchParams);
const tokenOr = (answer) => ({ url }) => (url.pathname === '/getSecsdkCsrfToken'
    ? new Response(null, { status: 200, headers: { 'x-ware-csrf-token': '0,FAKE-TOKEN,86400' } })
    : answer);
const tokenThenEmpty = () => fakeFetch(({ url }) => (url.pathname === '/getSecsdkCsrfToken'
    ? new Response(null, { status: 200, headers: { 'x-ware-csrf-token': '0,FAKE-TOKEN,86400' } })
    : new Response('', { status: 200 })));

// ---------------------------------------------------------------------------------------------------------------------
// fxg marketing-tools

const card = (code, over = {}) => ({
    menu_id: 610000 + code, icon: 'https://img.example.invalid/i.png', strategy_name: `测试工具${code}`, strategy_tool: code, strategy_desc: `测试说明${code}`,
    tutorial_url: 'https://school.example.invalid/t', activity_list_url: `/ffa/marketing/tools/test${code}`, jump_url: `/ffa/marketing/tools/test${code}/create`,
    applicable_shop: ['测试适用店铺'], applicable_scene: ['测试场景甲', '测试场景乙'], preview: 'https://img.example.invalid/p.png',
    no_permission_verify: false, tool_tags: [], ...over,
});
const cate = (label, tools, desc = '') => ({ label, strategy_tools: tools, cate_desc: desc });
const toolsAnswer = (cates, cards) => ({ code: 0, msg: 'success', st: 0, data: { tool_cates: cates, tool_cards: cards } });
const TOOLS = ['fxg', 'marketing-tools'];

test('marketing-tools sends the page request (POST, no body, _bid / from_platform / appid, no _ and s) and joins the cards to their categories', async () => {
    const fake = fakeTransport(() => toolsAnswer(
        [cate('测试类甲', [1, 8], '测试类甲说明'), cate('测试类乙', [3]), cate('测试空类', []), cate('测试重复类', [8])],
        [
            card(1, { tool_tags: ['测试标签'] }),
            card(8, { jump_url: '', tutorial_url: '' }),
            card(3, { activity_list_url: 'https://fxg.example.invalid/ffa/live_control/x', no_permission_verify: true }),
            card(9),
            card(10, { tool_tags: undefined }),
        ],
    ));
    const r = await run(TOOLS, fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    const req = fake.sent[0];
    assert.equal(req.method, 'POST');
    assert.equal(req.body, null, 'the page sends no body');
    assert.equal(pathOf(req), '/marketing/pc/v1/common/get_marketing_homepage_tools');
    assert.deepEqual(queryOf(req), { _bid: 'ecom_market_shop', from_platform: 'pc', appid: '1' }, 'no `_`, `s` or signature parameters');
    assert.equal(req.headers.some(([k]) => k.toLowerCase() === 'content-type'), false, 'a body-less POST carries no content type');
    assert.equal(req.headers.some(([k]) => k.toLowerCase() === 'agw-js-conv'), false, 'the marketing requests never carried the 商机 header');
    const res = r.json();
    assert.deepEqual(res.counts, { categories: 4, tools: 5 });
    assert.deepEqual(res.categories, [
        { label: '测试类甲', description: '测试类甲说明', tools: [1, 8] },
        { label: '测试类乙', description: '', tools: [3] },
        { label: '测试空类', description: '', tools: [] },
        { label: '测试重复类', description: '', tools: [8] },
    ]);
    const byTool = Object.fromEntries(res.tools.map((x) => [x.tool, x]));
    assert.deepEqual(byTool[1], {
        tool: 1, name: '测试工具1', description: '测试说明1', categories: ['测试类甲'], menuId: 610001,
        listPage: '/ffa/marketing/tools/test1', createPage: '/ffa/marketing/tools/test1/create', tutorialUrl: 'https://school.example.invalid/t',
        icon: 'https://img.example.invalid/i.png', preview: 'https://img.example.invalid/p.png',
        applicableShops: ['测试适用店铺'], applicableScenes: ['测试场景甲', '测试场景乙'], tags: ['测试标签'], noPermissionVerify: false,
    });
    assert.deepEqual(byTool[8].categories, ['测试类甲', '测试重复类'], 'a code listed by two categories has both');
    assert.equal(byTool[8].createPage, null, 'the platform\'s "" is no link');
    assert.equal(byTool[8].tutorialUrl, null);
    assert.equal(byTool[8].tags.length, 0, 'a list the platform sends as [] stays []');
    assert.equal(byTool[3].listPage, 'https://fxg.example.invalid/ffa/live_control/x');
    assert.equal(byTool[3].noPermissionVerify, true);
    assert.deepEqual(byTool[9].categories, [], 'no category lists code 9');
    assert.equal(byTool[10].tags, null, 'a list the answer lacks is null, not []');
});

test('marketing-tools: an empty catalogue is legitimate; a changed answer is SCHEMA_MISMATCH', async () => {
    const empty = await run(TOOLS, fakeTransport(() => toolsAnswer([], [])));
    assert.equal(empty.code, 0, empty.err);
    assert.deepEqual(empty.json().tools, []);
    assert.deepEqual(empty.json().counts, { categories: 0, tools: 0 });
    const bad = {
        'no data': { code: 0, msg: 'success', st: 0 },
        'data is a list': { code: 0, msg: 'success', st: 0, data: [] },
        'tool_cards missing': { code: 0, msg: 'success', st: 0, data: { tool_cates: [] } },
        'tool_cards null': { code: 0, msg: 'success', st: 0, data: { tool_cates: [], tool_cards: null } },
        'tool_cards is an object': { code: 0, msg: 'success', st: 0, data: { tool_cates: [], tool_cards: {} } },
        'tool_cates missing': { code: 0, msg: 'success', st: 0, data: { tool_cards: [card(1)] } },
        'tool_cates is a string': { code: 0, msg: 'success', st: 0, data: { tool_cates: 'x', tool_cards: [card(1)] } },
        'card without strategy_tool': toolsAnswer([], [card(1), { strategy_name: 'x' }]),
        'card is not an object': toolsAnswer([], [null]),
        'category without a label': toolsAnswer([{ strategy_tools: [1] }], [card(1)]),
    };
    for (const [label, answer] of Object.entries(bad)) {
        const fake = fakeTransport(() => answer);
        const r = await run(TOOLS, fake);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.equal(r.out, '', label);
        assert.equal(fake.sent.length, 1, `${label}: no retry`);
    }
    for (const body of ['', '<html>x</html>']) {
        const r = await run(TOOLS, fakeTransport(() => body));
        assert.equal(r.code, 1);
        assert.match(r.err, /\[SCHEMA_MISMATCH\].*not JSON/);
    }
});

test('marketing-tools: a platform error passes through with its code and words; a login answer is exit 77', async () => {
    const refused = await run(TOOLS, fakeTransport(() => ({ code: 500, msg: '测试服务异常', st: 500 })));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /\[PLATFORM_ERROR\].*code 500 — 测试服务异常/);
    const login = await run(TOOLS, fakeTransport(() => ({ code: 10008, msg: '登录信息已失效，请重新登录~' })));
    assert.equal(login.code, 77);
    assert.match(login.err, /\[SESSION_EXPIRED\]/);
});

test('marketing-tools: usage errors come before any request; --raw keeps the platform\'s whole answer', async () => {
    for (const [argv, message] of [
        [[...TOOLS, '--page-size', '5'], /unknown option --page-size/],
        [[...TOOLS, '--limit', '5'], /unknown option --limit/],
        [[...TOOLS, '--transport', 'ftp'], /--transport must be one of/],
        [[...TOOLS, '--session-file', '/x/s.json'], /--session-file applies to --transport http only/],
        [[...TOOLS, 'extra'], /unexpected argument "extra"/],
    ]) {
        const fake = neverSent();
        const r = await run(argv, fake);
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, message);
        assertUntouched(fake, argv.join(' '));
    }
    const answer = toolsAnswer([cate('测试类甲', [1])], [{ ...card(1), unseen_field: { a: 1 } }]);
    const raw = await run([...TOOLS, '--raw'], fakeTransport(() => answer));
    assert.equal(raw.code, 0, raw.err);
    assert.deepEqual(raw.json().response, answer);
    assert.equal(raw.json().tools, undefined);
    // Even raw refuses an answer whose card list is gone: that is not "the platform has no tools".
    const gone = await run([...TOOLS, '--raw'], fakeTransport(() => ({ code: 0, msg: 'success', st: 0, data: { tool_cates: [] } })));
    assert.equal(gone.code, 1);
});

// ---------------------------------------------------------------------------------------------------------------------
// fxg marketing-data

const stat = (label, valType, val, over = {}) => ({
    val: { val, ratio: valType === 3 ? `${(val / 100).toFixed(2)}%` : '', val_type: valType }, field_name: label, ratio_trend: 0,
    compare_data: { val: 0, ratio: '', val_type: 0 }, rate_data: { val: 0, ratio: '', val_type: 0 }, data_val_list: [],
    industry_data: { level: 1, industry_name: '测试行业', data: { val: 0, ratio: valType === 3 ? '0.00%' : '', val_type: valType } }, ...over,
});
const dataAnswer = (stats, extra = {}) => ({ code: 0, msg: '', data: { stats_data: stats, promotion_base_info: null, prod_list: null, ...extra } });
const sampleStats = () => ({
    market_order_user_cnt: stat('测试成交人数', 1, 12, { ratio_trend: -1, compare_data: { val: 1250, ratio: '12.50%', val_type: 3 } }),
    market_pay_amount: stat('测试成交金额', 2, 345600, { ratio_trend: 1, compare_data: { val: 30, ratio: '0.30%', val_type: 3 } }),
    market_rate: stat('测试营销占比', 3, 5678, { rate_data: { val: 250, ratio: '2.50%', val_type: 3 } }),
    coupon_use_cnt: stat('测试用券数', 1, 0),
});
const DATA = ['fxg', 'marketing-data'];

test('marketing-data sends the page request for the source (GET; source_type 1, date_type 2, _bid / from_platform / appid; no _ and s) and projects the metrics', async () => {
    const fake = fakeTransport(() => dataAnswer(sampleStats()));
    const r = await run(DATA, fake);
    assert.equal(r.code, 0, r.err);
    const req = fake.sent[0];
    assert.equal(req.method, 'GET');
    assert.equal(req.body, null);
    assert.equal(pathOf(req), '/marketing/marketing_data/v1/query_promotion_data');
    assert.deepEqual(queryOf(req), { source_type: '1', date_type: '2', _bid: 'ecom_market_shop', from_platform: 'pc', appid: '1' });
    const res = r.json();
    assert.deepEqual(res.request, { source: 'home', sourceType: 1, dateType: 2 });
    assert.deepEqual(res.counts, { metrics: 4 });
    const by = Object.fromEntries(res.metrics.map((m) => [m.metric, m]));
    assert.deepEqual(by.market_order_user_cnt, {
        metric: 'market_order_user_cnt', label: '测试成交人数', valueTypeName: 'count', value: 12, text: null, valueType: 1, percent: null,
        change: { value: 1250, text: '12.50%', valueType: 3, percent: 12.5, trend: -1 },
        rate: { value: 0, text: null, valueType: 0, percent: null },
        industry: { level: 1, name: '测试行业', value: 0, text: null, valueType: 1, percent: null },
        series: [],
    });
    assert.equal(by.market_pay_amount.valueTypeName, 'amount');
    assert.equal(by.market_pay_amount.value, 345600, 'an amount is the platform\'s integer, unconverted');
    assert.equal(by.market_pay_amount.percent, null);
    assert.equal(by.market_pay_amount.change.trend, 1);
    assert.equal(by.market_rate.valueTypeName, 'rate');
    assert.equal(by.market_rate.value, 5678);
    assert.equal(by.market_rate.text, '56.78%');
    assert.equal(by.market_rate.percent, 56.78, 'for a rate the value is the percentage times 100');
    assert.equal(by.market_rate.rate.percent, 2.5);
    assert.equal(by.market_rate.industry.text, '0.00%');
    assert.equal(by.coupon_use_cnt.value, 0, 'a real zero stays 0');
    assert.equal(by.coupon_use_cnt.change.trend, 0);
    assert.equal(res.promotionBaseInfo, null);
    assert.equal(res.prodList, null);
});

test('marketing-data --source: home 1, moneyoff 5, coupon 7 (or the numbers); anything else is a usage error before any request', async () => {
    for (const [flag, type, name] of [['moneyoff', '5', 'moneyoff'], ['coupon', '7', 'coupon'], ['home', '1', 'home'], ['5', '5', 'moneyoff'], ['7', '7', 'coupon'], ['1', '1', 'home']]) {
        const fake = fakeTransport(() => dataAnswer(sampleStats()));
        const r = await run([...DATA, '--source', flag], fake);
        assert.equal(r.code, 0, r.err);
        assert.equal(queryOf(fake.sent[0]).source_type, type);
        assert.equal(r.json().request.source, name);
    }
    for (const bad of ['2', '0', 'all', 'toString', '__proto__', '']) {
        const fake = neverSent();
        const r = await run([...DATA, '--source', bad], fake);
        assert.equal(r.code, 2, `--source "${bad}"`);
        assert.match(r.err, /--source must be home, moneyoff or coupon/);
        assertUntouched(fake, `--source "${bad}"`);
    }
    for (const argv of [[...DATA, '--date-type', '3'], [...DATA, '--page-size', '5'], [...DATA, '--transport', 'ftp']]) {
        const fake = neverSent();
        assert.equal((await run(argv, fake)).code, 2, argv.join(' '));
        assertUntouched(fake, argv.join(' '));
    }
});

test('marketing-data: a changed answer is SCHEMA_MISMATCH; missing parts of a metric are null; an answer without metrics is not "no data"', async () => {
    const bad = {
        'no data': { code: 0, msg: '' },
        'data is a list': { code: 0, msg: '', data: [] },
        'stats_data missing': { code: 0, msg: '', data: { promotion_base_info: null } },
        'stats_data null': { code: 0, msg: '', data: { stats_data: null } },
        'stats_data is a list': { code: 0, msg: '', data: { stats_data: [] } },
        'stats_data has no metric': dataAnswer({}),
        'metric is a number': dataAnswer({ a: 5 }),
        'metric without val': dataAnswer({ a: { field_name: 'x' } }),
        'val is a list': dataAnswer({ a: { val: [] } }),
        'val is null': dataAnswer({ a: { val: null } }),
    };
    for (const [label, answer] of Object.entries(bad)) {
        const fake = fakeTransport(() => answer);
        const r = await run(DATA, fake);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.equal(r.out, '', label);
        assert.equal(fake.sent.length, 1, `${label}: no retry`);
    }
    const partial = await run(DATA, fakeTransport(() => dataAnswer({ only_val: { val: { val: 7, val_type: 9 } } })));
    assert.equal(partial.code, 0, partial.err);
    assert.deepEqual(partial.json().metrics[0], {
        metric: 'only_val', label: null, valueTypeName: null, value: 7, text: null, valueType: 9, percent: null,
        change: null, rate: null, industry: null, series: null,
    });
});

test('marketing-data: a platform error passes through with its code and words; a login answer is exit 77; --raw keeps the whole answer', async () => {
    const refused = await run(DATA, fakeTransport(() => ({ code: 5001, msg: '测试参数无效', st: 5001 })));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /\[PLATFORM_ERROR\].*code 5001 — 测试参数无效/);
    assert.equal((await run(DATA, fakeTransport(() => ({ code: 10008, msg: '登录信息已失效，请重新登录~' })))).code, 77);
    const answer = dataAnswer(sampleStats(), { unseen: { a: 1 } });
    const raw = await run([...DATA, '--raw'], fakeTransport(() => answer));
    assert.equal(raw.code, 0, raw.err);
    assert.deepEqual(raw.json().response, answer);
    assert.equal(raw.json().metrics, undefined);
    assert.equal((await run([...DATA, '--raw'], fakeTransport(() => dataAnswer({})))).code, 1, 'raw still needs metrics: an empty map is not an answer');
});

// ---------------------------------------------------------------------------------------------------------------------
// fxg marketing-precision-templates

const template = (id, group, over = {}) => ({
    biz_group: group, template_id: `10000000000000${String(id).padStart(5, '0')}`, template_name: `测试模板${id}`, template_desc: `测试描述${id}`,
    template_subtitle: `测试副标题${id}`, crowd_info: { crowd_id: `crowd-${id}`, crowd_num: 0, crowd_biz_type: id, crowd_name: '测试人群', query_success: true },
    suggest_product_cnt: 0, img: [{ img_url: 'https://img.example.invalid/t.png', desc: '测试图' }], can_create: true, activity_type: 25, ...over,
});
const templatesAnswer = (map) => ({ code: 0, msg: '', data: { template_map: map }, st: 0 });
const fullMap = () => ({
    1: [template(1, 1, { template_tags: ['测试标签甲', '测试标签乙'], template_features: ['测试特性'] }), template(2, 1)],
    2: [template(3, 2)],
    3: [template(4, 3, { suggest_product_cnt: 12, crowd_info: { crowd_id: 'crowd-4', crowd_num: 345, crowd_biz_type: 4, crowd_name: '测试人群', query_success: false } })],
    4: [template(5, 4, { can_create: false })],
});
const TEMPLATES = ['fxg', 'marketing-precision-templates'];

test('marketing-precision-templates sends the page GET (biz_groups 1, 3, 2, 4 as repeated parameters, then _bid and appid; no _ and s) and projects the templates by group', async () => {
    const fake = fakeTransport(() => templatesAnswer(fullMap()));
    const r = await run(TEMPLATES, fake);
    assert.equal(r.code, 0, r.err);
    const req = fake.sent[0];
    assert.equal(req.method, 'GET');
    assert.equal(req.body, null);
    assert.equal(pathOf(req), '/marketing/precision_promotion/v1/get_precision_promotion_templates');
    assert.deepEqual([...new URL(req.url).searchParams],
        [['biz_groups', '1'], ['biz_groups', '3'], ['biz_groups', '2'], ['biz_groups', '4'], ['_bid', 'ecom_market_shop'], ['appid', '1']]);
    const res = r.json();
    assert.deepEqual(res.request, { bizGroups: [1, 3, 2, 4] });
    assert.equal(res.missingGroups, undefined);
    assert.equal(res.returned, 5);
    assert.deepEqual(res.groups.map((g) => [g.bizGroup, g.templates.length]), [[1, 2], [2, 1], [3, 1], [4, 1]]);
    assert.deepEqual(res.groups[0].templates[0], {
        templateId: '1000000000000000001', bizGroup: 1, name: '测试模板1', description: '测试描述1', subtitle: '测试副标题1', activityType: 25, canCreate: true,
        crowd: { id: 'crowd-1', num: 0, bizType: 1, name: '测试人群', querySuccess: true }, suggestProductCnt: 0,
        images: [{ url: 'https://img.example.invalid/t.png', desc: '测试图' }], tags: ['测试标签甲', '测试标签乙'], features: ['测试特性'],
    });
    assert.equal(res.groups[0].templates[1].tags, null, 'a field the template lacks is null, not []');
    assert.equal(res.groups[0].templates[1].features, null);
    assert.equal(typeof res.groups[0].templates[0].templateId, 'string');
    assert.equal(res.groups[0].templates[0].suggestProductCnt, 0, 'a real zero stays 0');
    assert.equal(res.groups[2].templates[0].crowd.num, 345);
    assert.equal(res.groups[2].templates[0].crowd.querySuccess, false);
    assert.equal(res.groups[3].templates[0].canCreate, false);
});

test('marketing-precision-templates: a missing group is listed, not "no templates"; a changed answer is SCHEMA_MISMATCH', async () => {
    const map = fullMap();
    delete map[4];
    const partial = await run(TEMPLATES, fakeTransport(() => templatesAnswer(map)));
    assert.equal(partial.code, 0, partial.err);
    assert.deepEqual(partial.json().missingGroups, [4]);
    assert.deepEqual(partial.json().groups.map((g) => g.bizGroup), [1, 2, 3]);
    const extra = await run(TEMPLATES, fakeTransport(() => templatesAnswer({ ...fullMap(), 5: [template(9, 5)] })));
    assert.deepEqual(extra.json().groups.map((g) => g.bizGroup), [1, 2, 3, 4, 5], 'a group nobody asked for is shown as sent');
    const emptyGroup = await run(TEMPLATES, fakeTransport(() => templatesAnswer({ ...fullMap(), 2: [] })));
    assert.equal(emptyGroup.code, 0, emptyGroup.err);
    assert.deepEqual(emptyGroup.json().groups[1], { bizGroup: 2, templates: [] });
    const bad = {
        'no data': { code: 0, msg: '' },
        'data is a list': { code: 0, msg: '', data: [] },
        'template_map missing': { code: 0, msg: '', data: {} },
        'template_map null': { code: 0, msg: '', data: { template_map: null } },
        'template_map is a list': { code: 0, msg: '', data: { template_map: [] } },
        'no requested group in the map': templatesAnswer({}),
        'only an unrequested group': templatesAnswer({ 7: [template(1, 7)] }),
        'a group is an object': templatesAnswer({ ...fullMap(), 2: { a: 1 } }),
        'a group is null': templatesAnswer({ ...fullMap(), 3: null }),
        'a template without template_id': templatesAnswer({ ...fullMap(), 1: [template(1, 1), { template_name: 'x' }] }),
        'a template is not an object': templatesAnswer({ ...fullMap(), 1: ['x'] }),
    };
    for (const [label, answer] of Object.entries(bad)) {
        const fake = fakeTransport(() => answer);
        const r = await run(TEMPLATES, fake);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.equal(r.out, '', label);
        assert.equal(fake.sent.length, 1, `${label}: no retry`);
    }
});

test('marketing-precision-templates: platform error and login answer; usage errors before any request; --raw keeps the whole answer', async () => {
    assert.match((await run(TEMPLATES, fakeTransport(() => ({ code: 500, msg: '测试异常', st: 500 })))).err, /\[PLATFORM_ERROR\].*code 500 — 测试异常/);
    assert.equal((await run(TEMPLATES, fakeTransport(() => ({ code: 10008, msg: '登录信息已失效，请重新登录~' })))).code, 77);
    for (const argv of [[...TEMPLATES, '--group', '1'], [...TEMPLATES, '--limit', '3'], [...TEMPLATES, '--session-file', '/x/s.json']]) {
        const fake = neverSent();
        assert.equal((await run(argv, fake)).code, 2, argv.join(' '));
        assertUntouched(fake, argv.join(' '));
    }
    const answer = templatesAnswer({ ...fullMap(), 1: [{ ...template(1, 1), unseen_field: 'x' }] });
    const raw = await run([...TEMPLATES, '--raw'], fakeTransport(() => answer));
    assert.equal(raw.code, 0, raw.err);
    assert.deepEqual(raw.json().response, answer);
    assert.equal(raw.json().groups, undefined);
    const map = fullMap();
    delete map[2];
    assert.deepEqual((await run([...TEMPLATES, '--raw'], fakeTransport(() => templatesAnswer(map)))).json().missingGroups, [2]);
});

// ---------------------------------------------------------------------------------------------------------------------
// The listings that were only ever seen empty: fxg marketing-moneyoff, marketing-multi-deduction, marketing-product-activities.
// Their rows have never been seen, so only the count is read (the first two) or the rows are passed as sent (the third).

const MONEYOFF = ['fxg', 'marketing-moneyoff'];
const moneyoffAnswer = (data) => ({ code: 0, msg: 'success', st: 0, data });

test('marketing-moneyoff sends the page GET (activity_status 0, page 1, pageSize 20, _bid, appid; no from_platform, no _ and s); total 0 is an empty, complete listing', async () => {
    const fake = fakeTransport(() => moneyoffAnswer({ total: 0, page: 1, size: 20 }));
    const r = await run(MONEYOFF, fake);
    assert.equal(r.code, 0, r.err);
    const req = fake.sent[0];
    assert.equal(req.method, 'GET');
    assert.equal(req.body, null);
    assert.equal(pathOf(req), '/marketing/activity/v1/query_full_discount_activity');
    assert.deepEqual([...new URL(req.url).searchParams], [['activity_status', '0'], ['page', '1'], ['pageSize', '20'], ['_bid', 'ecom_market_shop'], ['appid', '1']]);
    const { note, ...res } = r.json();
    assert.deepEqual(res, {
        site: 'fxg', command: 'marketing-moneyoff', request: { activityStatus: 0, page: 1, pageSize: 20 }, total: 0, returned: 0, complete: true, rows: [],
    });
    // Empty for this request is not "the shop has none": what activity_status 0 selects was never established, and the result itself says so.
    assert.match(note, /reports 0 rows for this request \(activity_status 0, page 1, pageSize 20\)/);
    assert.match(note, /what activity_status 0 selects .* is not established/);
    assert.match(note, /not as "the shop has no 满减 activities"/);
});

test('marketing-moneyoff: a positive total is reported, never as an empty list; --raw returns the platform\'s answer; contradictions are SCHEMA_MISMATCH', async () => {
    const some = await run(MONEYOFF, fakeTransport(() => moneyoffAnswer({ total: 3, page: 1, size: 20, list: [{ id: 1 }] })));
    assert.equal(some.code, 0, some.err);
    const res = some.json();
    assert.equal(res.total, 3);
    assert.equal(res.rows, null, 'the row list was never seen, so none is guessed: null, not []');
    assert.equal(res.returned, null);
    assert.equal(res.complete, false);
    assert.match(res.note, /the platform reports 3 rows.*only ever seen an empty answer.*--raw/);
    const answer = moneyoffAnswer({ total: 3, page: 1, size: 20, list: [{ id: 1 }] });
    const raw = await run([...MONEYOFF, '--raw'], fakeTransport(() => answer));
    assert.equal(raw.code, 0, raw.err);
    assert.deepEqual(raw.json().response, answer);
    assert.equal(raw.json().total, 3);
    const one = await run(MONEYOFF, fakeTransport(() => moneyoffAnswer({ total: 1 })));
    assert.match(one.json().note, /reports 1 row,/);
    const bad = {
        'no data': { code: 0, msg: 'success', st: 0 },
        'data is a list': moneyoffAnswer([]),
        'data null': moneyoffAnswer(null),
        'total missing': moneyoffAnswer({ page: 1, size: 20 }),
        'total is text': moneyoffAnswer({ total: 'many' }),
        'total negative': moneyoffAnswer({ total: -1 }),
        'total fractional': moneyoffAnswer({ total: 1.5 }),
        'page is text': moneyoffAnswer({ total: 0, page: 'x' }),
        'size is text': moneyoffAnswer({ total: 0, size: 'x' }),
        'total 0 with rows beside it': moneyoffAnswer({ total: 0, list: [{ id: 1 }] }),
    };
    for (const [label, body] of Object.entries(bad)) {
        for (const extra of [[], ['--raw']]) {
            const fake = fakeTransport(() => body);
            const r = await run([...MONEYOFF, ...extra], fake);
            assert.equal(r.code, 1, `${label} ${extra.join(' ')}`);
            assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
            assert.equal(r.out, '');
            assert.equal(fake.sent.length, 1, `${label}: no retry`);
        }
    }
    const emptyList = await run(MONEYOFF, fakeTransport(() => moneyoffAnswer({ total: 0, list: [] })));
    assert.equal(emptyList.code, 0, 'an empty list beside total 0 is consistent');
});

test('marketing-moneyoff: platform error and login answer; usage errors before any request', async () => {
    assert.match((await run(MONEYOFF, fakeTransport(() => ({ code: 500, msg: '测试异常', st: 500 })))).err, /\[PLATFORM_ERROR\].*code 500 — 测试异常/);
    assert.equal((await run(MONEYOFF, fakeTransport(() => ({ code: 10008, msg: '登录信息已失效，请重新登录~' })))).code, 77);
    for (const argv of [[...MONEYOFF, '--status', '1'], [...MONEYOFF, '--page-size', '5'], [...MONEYOFF, '--limit', '5'], [...MONEYOFF, '--transport', 'ftp']]) {
        const fake = neverSent();
        assert.equal((await run(argv, fake)).code, 2, argv.join(' '));
        assertUntouched(fake, argv.join(' '));
    }
});

const MULTI = ['fxg', 'marketing-multi-deduction'];

test('marketing-multi-deduction sends the page POST ({ page: 1, page_size: 1 }, _bid / from_platform / appid) and reads only the count', async () => {
    const fake = fakeTransport(() => moneyoffAnswer({ total: 0 }));
    const r = await run(MULTI, fake);
    assert.equal(r.code, 0, r.err);
    const req = fake.sent[0];
    assert.equal(req.method, 'POST');
    assert.equal(pathOf(req), '/marketing/multi_deduction/v1/list_multi_deduction');
    assert.deepEqual(queryOf(req), { _bid: 'ecom_market_shop', from_platform: 'pc', appid: '1' });
    assert.deepEqual(bodyOf(req), { page: 1, page_size: 1 });
    const { note, ...res } = r.json();
    assert.deepEqual(res, { site: 'fxg', command: 'marketing-multi-deduction', request: { page: 1, pageSize: 1 }, total: 0, returned: 0, complete: true, rows: [] });
    assert.match(note, /reports 0 rows for this request \(page 1, page_size 1\)/);
    assert.match(note, /what this list holds is not established/);
    assert.match(note, /not as "the shop has none"/);
    // A positive total is known but not listed; rows are never guessed.
    const some = await run(MULTI, fakeTransport(() => moneyoffAnswer({ total: 2, items: [{ a: 1 }, { a: 2 }] })));
    assert.equal(some.json().total, 2);
    assert.equal(some.json().rows, null);
    assert.equal(some.json().complete, false);
    const answer = moneyoffAnswer({ total: 2, items: [{ a: 1 }, { a: 2 }] });
    assert.deepEqual((await run([...MULTI, '--raw'], fakeTransport(() => answer))).json().response, answer);
});

test('marketing-multi-deduction: a changed answer is SCHEMA_MISMATCH; platform error, login answer and usage errors', async () => {
    for (const [label, body] of Object.entries({
        'no data': { code: 0, msg: '', st: 0 },
        'data is a list': moneyoffAnswer([]),
        'total missing': moneyoffAnswer({}),
        'total is null': moneyoffAnswer({ total: null }),
        'total is text': moneyoffAnswer({ total: 'x' }),
        'total 0 with rows beside it': moneyoffAnswer({ total: 0, rows: [{ a: 1 }] }),
    })) {
        const fake = fakeTransport(() => body);
        const r = await run(MULTI, fake);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.equal(fake.sent.length, 1, label);
    }
    assert.match((await run(MULTI, fakeTransport(() => ({ code: 500, msg: '测试异常' })))).err, /\[PLATFORM_ERROR\].*code 500 — 测试异常/);
    assert.equal((await run(MULTI, fakeTransport(() => ({ code: 10008, msg: '登录信息已失效，请重新登录~' })))).code, 77);
    for (const argv of [[...MULTI, '--page-size', '5'], [...MULTI, '--limit', '5'], [...MULTI, '--session-file', '/x/s.json']]) {
        const fake = neverSent();
        assert.equal((await run(argv, fake)).code, 2, argv.join(' '));
        assertUntouched(fake, argv.join(' '));
    }
});

const ACTIVITIES = ['fxg', 'marketing-product-activities'];
const actRow = (n) => ({ some_field: `测试行${n}`, n });
const actAnswer = (rows, total = rows.length) => ({ code: 0, msg: 'success', st: 0, data: rows, total });

test('marketing-product-activities sends the page POST (query_scene, order_by_code sell_num:desc, page from 1, page_size 10) and passes rows as sent', async () => {
    const fake = fakeTransport(() => actAnswer([]));
    const r = await run(ACTIVITIES, fake);
    assert.equal(r.code, 0, r.err);
    const req = fake.sent[0];
    assert.equal(req.method, 'POST');
    assert.equal(pathOf(req), '/marketing/pc/v1/common/get_product_activity_list');
    assert.deepEqual(queryOf(req), { _bid: 'ecom_market_shop', from_platform: 'pc', appid: '1' });
    assert.deepEqual(bodyOf(req), { query_scene: 'product_activity_view_coupon_manage_page', order_by_code: 'sell_num:desc', page: 1, page_size: 10 });
    const res = r.json();
    assert.deepEqual(res.request, { queryScene: 'product_activity_view_coupon_manage_page', orderByCode: 'sell_num:desc' });
    assert.equal(res.rowsProjected, false);
    assert.equal(res.total, 0);
    assert.equal(res.returned, 0);
    assert.equal(res.complete, true);
    assert.deepEqual(res.rows, []);
    // Empty for this request is not "the shop has none": which products this view lists was never established, and the result says so.
    assert.match(res.note, /reports 0 rows for this request \(query_scene product_activity_view_coupon_manage_page, order_by_code sell_num:desc\)/);
    assert.match(res.note, /which products this view lists .* is not established/);
    // Rows nobody has seen are returned exactly as the platform sends them (each is an object; nothing else about it is assumed).
    const rows = [actRow(1), { totally: { different: ['shape'] } }];
    const some = await run(ACTIVITIES, fakeTransport(() => actAnswer(rows)));
    assert.deepEqual(some.json().rows, rows);
    assert.equal(some.json().complete, true);
    assert.equal(some.json().note, undefined, 'a listing that has rows needs no caveat about being empty');
});

test('marketing-product-activities pages: several pages from 1 at size 10, a short last page, --limit, --max-pages, a repeated first row, an inconsistent total', async () => {
    const chunk = (from, n) => Array.from({ length: n }, (_, i) => actRow(from + i));
    const pageOf = (req) => bodyOf(req).page;
    const three = fakeTransport((req) => actAnswer(pageOf(req) === 1 ? chunk(0, 10) : pageOf(req) === 2 ? chunk(10, 10) : chunk(20, 4), 24));
    const all = await run([...ACTIVITIES, '--max-pages', '9'], three);
    assert.equal(all.code, 0, all.err);
    assert.deepEqual(three.sent.map((q) => [bodyOf(q).page, bodyOf(q).page_size]), [[1, 10], [2, 10], [3, 10]]);
    assert.equal(all.json().returned, 24);
    assert.equal(all.json().complete, true);
    assert.equal(all.json().pages, 3);
    const many = fakeTransport((req) => actAnswer(chunk(pageOf(req) * 10, 10), 500));
    const capped = await run(ACTIVITIES, many);
    assert.equal(many.sent.length, 5, 'stops after 5 requests without --limit or --max-pages');
    assert.equal(capped.json().complete, false);
    const lim = fakeTransport((req) => actAnswer(chunk(pageOf(req) * 10, 10), 500));
    const limited = await run([...ACTIVITIES, '--limit', '15'], lim);
    assert.equal(lim.sent.length, 2);
    assert.equal(limited.json().returned, 15);
    assert.equal(limited.json().complete, false);
    const wide = fakeTransport((req) => actAnswer(chunk(pageOf(req) * 10, 10), 500));
    await run([...ACTIVITIES, '--limit', '80'], wide);
    assert.equal(wide.sent.length, 8, 'an explicit --limit is not cut short by the default of 5 requests');
    const stuck = fakeTransport(() => actAnswer(chunk(0, 10), 30));
    const dup = await run(ACTIVITIES, stuck);
    assert.equal(dup.code, 1);
    assert.match(dup.err, /\[SCHEMA_MISMATCH\].*same first row/);
    // A positive total with an empty page: the read ends, and the result says it is not complete.
    const hollow = await run(ACTIVITIES, fakeTransport(() => actAnswer([], 4)));
    assert.equal(hollow.code, 0, hollow.err);
    assert.equal(hollow.json().complete, false);
    assert.equal(hollow.json().total, 4);
    assert.equal(hollow.json().note, undefined, 'a total above 0 is not "empty for this request"');
    // The "empty for this request" note is for an answer that was empty: rows that were read are not called 0 rows because a later page said total 0.
    const shrunk = fakeTransport((req) => (pageOf(req) === 1 ? actAnswer(chunk(0, 10), 25) : actAnswer([], 0)));
    const gone = await run(ACTIVITIES, shrunk);
    assert.equal(gone.code, 0, gone.err);
    assert.equal(gone.json().returned, 10);
    assert.equal(gone.json().note, undefined);
});

test('marketing-product-activities: a changed answer is SCHEMA_MISMATCH; platform error, login answer, usage errors and --raw', async () => {
    for (const [label, body] of Object.entries({
        'data missing': { code: 0, msg: '', st: 0, total: 0 },
        'data null': { code: 0, msg: '', st: 0, data: null, total: 0 },
        'data is an object': { code: 0, msg: '', st: 0, data: { list: [] }, total: 0 },
        'total missing': { code: 0, msg: '', st: 0, data: [] },
        'total is text': { code: 0, msg: '', st: 0, data: [], total: 'x' },
        'total negative': { code: 0, msg: '', st: 0, data: [], total: -2 },
        'total 0 with rows beside it': { code: 0, msg: '', st: 0, data: [actRow(1)], total: 0 },
        'a row that is null': { code: 0, msg: '', st: 0, data: [null], total: 1 },
        'a row that is a number': { code: 0, msg: '', st: 0, data: [actRow(1), 1], total: 2 },
        'a row that is a string': { code: 0, msg: '', st: 0, data: ['x'], total: 1 },
        'a row that is a list': { code: 0, msg: '', st: 0, data: [[]], total: 1 },
    })) {
        const fake = fakeTransport(() => body);
        const r = await run(ACTIVITIES, fake);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.equal(r.out, '', label);
        assert.equal(fake.sent.length, 1, label);
        // --raw changes nothing here (the rows are always as sent), so it is refused the same way.
        const raw = await run([...ACTIVITIES, '--raw'], fakeTransport(() => body));
        assert.equal(raw.code, 1, `${label} --raw`);
    }
    // The contradiction is named, like the 满减 and multi-deduction commands name theirs.
    const contradiction = await run(ACTIVITIES, fakeTransport(() => ({ code: 0, msg: '', st: 0, data: [actRow(1)], total: 0 })));
    assert.match(contradiction.err, /"total" is 0 but "data" carries rows/);
    const notObject = await run(ACTIVITIES, fakeTransport(() => ({ code: 0, msg: '', st: 0, data: [actRow(1), null], total: 2 })));
    assert.match(notObject.err, /row 1 of "data" is not an object/);
    // A later page is checked as well, and the read stops there.
    const paged = fakeTransport((req) => (bodyOf(req).page === 1
        ? actAnswer(Array.from({ length: 10 }, (_, i) => actRow(i)), 40)
        : { code: 0, msg: '', st: 0, data: [null], total: 40 }));
    const stopped = await run([...ACTIVITIES, '--max-pages', '4'], paged);
    assert.equal(stopped.code, 1);
    assert.match(stopped.err, /商品活动视图 page 2: row 0 of "data" is not an object/);
    assert.equal(paged.sent.length, 2, 'page 3 was never requested');
    assert.match((await run(ACTIVITIES, fakeTransport(() => ({ code: 500, msg: '测试异常' })))).err, /\[PLATFORM_ERROR\].*code 500 — 测试异常/);
    assert.equal((await run(ACTIVITIES, fakeTransport(() => ({ code: 10008, msg: '登录信息已失效，请重新登录~' })))).code, 77);
    for (const [argv, message] of [
        [[...ACTIVITIES, '--page-size', '11'], /--page-size must be at most 10/],
        [[...ACTIVITIES, '--limit', '0'], /--limit must be a positive integer/],
        [[...ACTIVITIES, '--max-pages', 'x'], /--max-pages must be a positive integer/],
        [[...ACTIVITIES, '--scene', 'x'], /unknown option --scene/],
        [[...ACTIVITIES, '--transport', 'ftp'], /--transport must be one of/],
    ]) {
        const fake = neverSent();
        const r = await run(argv, fake);
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, message);
        assertUntouched(fake, argv.join(' '));
    }
    const rows = [actRow(1)];
    const raw = await run([...ACTIVITIES, '--raw'], fakeTransport(() => actAnswer(rows)));
    assert.equal(raw.code, 0, raw.err);
    assert.deepEqual(raw.json().rows, rows, '--raw is accepted; the rows are as sent either way');
});

// ---------------------------------------------------------------------------------------------------------------------
// The 营销 family over HTTP (marketing-tools stands for the POSTs, marketing-data for the GETs).

test('marketing-tools over HTTP: the same body-less POST after the token step, no browser, and the transport says how it travelled', async () => {
    const file = sessionAt(['fxg']);
    const fetch = fakeFetch(tokenOr(toolsAnswer([cate('测试类甲', [1])], [card(1)])));
    const r = await runHttp([...TOOLS, '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fetch.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`),
        ['HEAD /getSecsdkCsrfToken', 'POST /marketing/pc/v1/common/get_marketing_homepage_tools']);
    const post = fetch.calls[1];
    assert.deepEqual(Object.fromEntries(new URL(post.url).searchParams), { _bid: 'ecom_market_shop', from_platform: 'pc', appid: '1' });
    assert.equal(post.body, undefined);
    assert.equal(post.headers['x-secsdk-csrf-token'], 'FAKE-TOKEN');
    const res = r.json();
    assert.deepEqual(res.tools.map((x) => x.tool), [1]);
    assert.equal(res.transport.kind, 'http');
    assert.equal(res.transport.pageSignature, false);
    assert.equal(res.transport.platformRequests, 2);
    assert.doesNotMatch(r.out + r.err, /FAKE-TOKEN|FAKE-SESSION-VALUE/);
});

test('marketing-tools over HTTP: a 200 with a 0-byte body is SCHEMA_MISMATCH with exactly one request sent, not an empty catalogue', async () => {
    const file = sessionAt(['fxg']);
    const fetch = tokenThenEmpty();
    const r = await runHttp([...TOOLS, '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(r.code, 1);
    assert.match(r.err, /\[SCHEMA_MISMATCH\].*not JSON \(HTTP 200, 0 bytes\)/);
    assert.match(r.err, /--transport page/);
    assert.equal(r.out, '');
    assert.equal(fetch.calls.filter((c) => c.method === 'POST').length, 1, 'the command\'s request was sent once and not retried');
    assert.equal(fetch.calls.length, 2, 'the token request plus the one request');
});

test('marketing-data over HTTP: the same GET (no token step for a GET, no browser); a 0-byte 200 is SCHEMA_MISMATCH with one request, not zero statistics', async () => {
    const file = sessionAt(['fxg']);
    const fetch = fakeFetch(() => dataAnswer(sampleStats()));
    const r = await runHttp([...DATA, '--source', 'coupon', '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fetch.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`), ['GET /marketing/marketing_data/v1/query_promotion_data']);
    assert.deepEqual(Object.fromEntries(new URL(fetch.calls[0].url).searchParams),
        { source_type: '7', date_type: '2', _bid: 'ecom_market_shop', from_platform: 'pc', appid: '1' });
    assert.equal(r.json().transport.kind, 'http');
    assert.equal(r.json().transport.platformRequests, 1);
    assert.equal(r.json().counts.metrics, 4);

    const empty = fakeFetch(() => new Response('', { status: 200 }));
    const bad = await runHttp([...DATA, '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(bad.code, 1);
    assert.match(bad.err, /\[SCHEMA_MISMATCH\].*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(empty.calls.length, 1, 'one request, not retried');
    assert.equal(bad.out, '');
});

// ---------------------------------------------------------------------------------------------------------------------
// Every 营销 command: the transport it made is closed on every path, and the HTTP form of the ones without a test of their own.

/** One minimal valid call of each 营销 command: its arguments and an answer it accepts. */
const CASES = {
    'marketing-tools': [[], toolsAnswer([cate('测试类甲', [1])], [card(1)])],
    'marketing-data': [[], dataAnswer(sampleStats())],
    'marketing-precision-templates': [[], templatesAnswer(fullMap())],
    'marketing-moneyoff': [[], moneyoffAnswer({ total: 0, page: 1, size: 20 })],
    'marketing-multi-deduction': [[], moneyoffAnswer({ total: 0 })],
    'marketing-product-activities': [[], actAnswer([actRow(1)])],
};

test('every 营销 command closes the transport it made — on a result, a changed answer, a platform error, a login answer and a wall', async () => {
    for (const [name, [args, ok]] of Object.entries(CASES)) {
        for (const [path, handler, status, code] of [
            ['a result', () => ok, 200, 0],
            ['a changed answer', () => ({ code: 0, msg: '' }), 200, 1],
            ['a platform error', () => ({ code: 500, msg: '测试错误' }), 200, 1],
            ['a login answer', () => ({ code: 10008, msg: '登录信息已失效，请重新登录~' }), 200, 77],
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

test('the other 营销 commands over HTTP: the same request (a POST after the token step, a GET without), and a 0-byte 200 is SCHEMA_MISMATCH with one request — not an empty listing', async () => {
    const file = sessionAt(['fxg']);
    const shapes = {
        'marketing-precision-templates': ['GET', '/marketing/precision_promotion/v1/get_precision_promotion_templates', undefined, false],
        'marketing-moneyoff': ['GET', '/marketing/activity/v1/query_full_discount_activity', undefined, false],
        'marketing-product-activities': ['POST', '/marketing/pc/v1/common/get_product_activity_list', 'pc', true],
        'marketing-multi-deduction': ['POST', '/marketing/multi_deduction/v1/list_multi_deduction', 'pc', true],
    };
    for (const [name, [method, path, fromPlatform, hasBody]] of Object.entries(shapes)) {
        const [args, ok] = CASES[name];
        const argv = ['fxg', name, ...args, '--transport', 'http', '--session-file', file];
        const fetch = fakeFetch(tokenOr(ok));
        const r = await runHttp(argv, { fetch, extra: { commands: COMMANDS } });
        assert.equal(r.code, 0, `${name}: ${r.err}`);
        assert.deepEqual(fetch.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`),
            [...(method === 'POST' ? ['HEAD /getSecsdkCsrfToken'] : []), `${method} ${path}`], name);
        const request = fetch.calls.at(-1);
        const query = new URL(request.url).searchParams;
        assert.equal(query.get('_bid'), 'ecom_market_shop', name);
        assert.equal(query.get('appid'), '1', name);
        assert.equal(query.get('from_platform') ?? undefined, fromPlatform, `${name}: from_platform only where the page sends it`);
        for (const banned of ['a_bogus', 'verifyFp', 'fp', '_', 's']) assert.equal(query.has(banned), false, `${name} does not send ${banned}`);
        if (method === 'POST') assert.equal(request.headers['x-secsdk-csrf-token'], 'FAKE-TOKEN', name);
        assert.equal(request.headers['content-type'], hasBody ? 'application/json;charset=UTF-8' : undefined, `${name}: a JSON body says so, a GET has none`);
        assert.equal(r.json().transport.kind, 'http', name);
        assert.equal(r.json().transport.pageSignature, false, name);
        assert.equal(r.json().transport.platformRequests, method === 'POST' ? 2 : 1, name);
        assert.doesNotMatch(r.out + r.err, /FAKE-TOKEN|FAKE-SESSION-VALUE/, name);

        const empty = tokenThenEmpty();
        const bad = await runHttp(argv, { fetch: empty, extra: { commands: COMMANDS } });
        assert.equal(bad.code, 1, name);
        assert.match(bad.err, /\[SCHEMA_MISMATCH\].*not JSON \(HTTP 200, 0 bytes\)/, name);
        assert.equal(bad.out, '', name);
        assert.equal(empty.calls.filter((c) => c.method !== 'HEAD').length, 1, `${name}: the command's request was sent once and not retried`);
    }
    // The repeated biz_groups parameter keeps the page's order over HTTP too.
    const groups = fakeFetch(() => templatesAnswer(fullMap()));
    await runHttp(['fxg', 'marketing-precision-templates', '--transport', 'http', '--session-file', file], { fetch: groups, extra: { commands: COMMANDS } });
    assert.deepEqual(new URL(groups.calls[0].url).searchParams.getAll('biz_groups'), ['1', '3', '2', '4']);
});
