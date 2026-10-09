import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as operating from '../src/commands/buyin/data-operating.mjs';
import * as content from '../src/commands/buyin/data-content.mjs';
import * as user from '../src/commands/buyin/data-user.mjs';
import * as selection from '../src/commands/buyin/data-selection.mjs';
import * as financial from '../src/commands/buyin/data-financial-orders.mjs';
import * as common from '../src/commands/buyin/data-common.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';

// 百应 数据 commands (data-operating, data-content, data-user, …). The page path uses a fake transport answering canned JSON; the
// HTTP path an injected fetch. `commands` is the test hook that runs a command module through the real dispatch, registered or not.
// Every id, name and number below is made up; the structure is the one captured on 2026-09-28.

const MODULES = { 'data-operating': operating, 'data-content': content, 'data-user': user, 'data-selection': selection, 'data-financial-orders': financial };
const COMMANDS = { buyin: MODULES };

function fakeTransport(handler) {
    const sent = [];
    const state = { made: 0, closed: 0 };
    return {
        sent,
        state,
        make: () => {
            state.made += 1;
            return {
                async request(req) {
                    sent.push(req);
                    const out = handler(req, sent.length);
                    const text = typeof out === 'string' ? out : JSON.stringify(out);
                    return { sent: true, status: 200, text, responseURL: req.url, signing: {} };
                },
                async evaluate() { return {}; },
                close() { state.closed += 1; },
            };
        },
    };
}

async function run(command, argv, fake, io = {}) {
    const out = [];
    const err = [];
    const code = await main(['buyin', command, ...argv], {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: fake?.make, commands: COMMANDS, ...io,
    });
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}

const queryOf = (req) => Object.fromEntries(new URL(req.url).searchParams);
const pathOf = (req) => new URL(req.url).pathname;
const clone = (x) => JSON.parse(JSON.stringify(x));
const envelope = (data, extra = {}) => ({ st: 0, code: 0, msg: '', data, total: 0, extra: { log_id: 'log-made-up', now: 1790000000 }, ...extra });

// ---- answer builders (values made up, structure as captured) ----

const card = (type, name, value, { unit = '', change = '1.00%', rise = true, hover = '测试说明' } = {}) => ({ name, value, unit, rise, change, hover, type });
/** The platform sends the last day first and then the other days ascending. */
const trend = (type, name, nums) => ({
    name, trend_type: type,
    items: ['20260927', '20260921', '20260922', '20260923', '20260924', '20260925', '20260926'].map((time, i) => ({ time, num: nums[i] })),
});
const analysisBlock = (val, over = {}) => ({ val, level: '中', rise: true, change: '1.50%', overstep: '超过10%同行', suggestion: '测试建议', ...over });

const OPERATING_SUMMARY = envelope({
    item_list: [
        card(1, '投放商品数', '120', { change: '-2.50%', rise: false }),
        card(2, '动销商品数', '7', { change: '-' }),
        card(6, '成交金额', '1.23', { unit: '万', change: '10.00%' }),
        card(7, '退款金额', '1,234.50', { unit: '元' }),
    ],
    trend_list: [trend(1, '投放商品数', ['120', '118', '119', '119', '120', '120', '121']), trend(2, '动销商品数', ['3', '1', '2', '2', '3', '4', '5'])],
    analysis_data: {
        sold_product_ratio: analysisBlock('0.058333'),
        product_refund_rate: analysisBlock('0.100000', { change: '-', rise: false }),
        avg_cos_ratio: analysisBlock('0.150000'),
    },
    period: ['2026/09/21', '20260927'],
});
const CONTENT_SUMMARY = envelope({
    item_list: [card(1, '合作达人总数', '5'), card(4, '总成交金额', '2.50', { unit: '万' }), card(5, '总退款金额', '100.00', { unit: '元' })],
    trend_list: [trend(1, '合作达人总数', ['5', '4', '4', '5', '5', '5', '5']), trend(2, '合作内容总数', ['9', '8', '8', '9', '9', '9', '9'])],
    period: ['20260920', '20260927'],
});
const USER_SUMMARY = envelope({
    item_list: [card(1, '潜客数', '320'), card(2, '新客数', '30'), card(3, '老客数', '3')],
    trend_list: [trend(1, '潜客数', ['320', '290', '291', '292', '295', '298', '299']), trend(2, '新客数', ['30', '2', '3', '4', '5', '6', '7'])],
    period: ['20260920', '20260927'],
});

const info = (n) => ({
    name: `测试达人${n}`, avatar: `https://example.invalid/avatar-${n}.jpg?x-signature=SECRET-${n}`, level: `L${n}`, category: '测试类目', area: '测试地区', uid: `MS4wLjABAAAA-made-up-uid-${n}`,
});
const OPERATING_ROWS = [
    { author_info: info(1), rise: true, pay_order_change: '1.234567', pay_order_cnt: '', pay_order_amount: '', data_visible_status: 2 },
    { author_info: info(2), rise: false, pay_order_change: '0.500000', pay_order_cnt: '12', pay_order_amount: '￥123.45', data_visible_status: 1 },
];
const CONTENT_ROWS = [
    { author_info: info(1), pay_order_amount: '', coop_content_cnt: '3', interested_user_cnt: '120', estimated_cos_fee: '￥1,234', coop_content_extra: { coop_content_cnt_live: '1', coop_content_cnt_video: '1', coop_content_cnt_artc_video: '1' }, data_visible_status: 2 },
    { author_info: info(2), pay_order_amount: '￥99.00', coop_content_cnt: '0', interested_user_cnt: '0', estimated_cos_fee: '￥0', coop_content_extra: { coop_content_cnt_live: '0', coop_content_cnt_video: '0', coop_content_cnt_artc_video: '0' }, data_visible_status: 1 },
];
const USER_ROWS = [
    { author_info: info(1), potential_user_cnt: '120', new_user_cnt: '12', loyal_user_cnt: '3' },
    { author_info: info(2), potential_user_cnt: '0', new_user_cnt: '0', loyal_user_cnt: '0' },
];

/** What each command is: its endpoints, the query the page sent, the made-up answers and what a row projects to. */
const SPECS = {
    'data-operating': {
        summaryPath: '/pc/api/operation/getOperatingData', authorsPath: '/pc/api/operation/getOperatingList',
        summaryQuery: { media_type: '0', time_range: '2', trend_type: '1,2' },
        authorsQuery: { media_type: '0', time_range: '2', trend_type: '1,2', list_type: '1' },
        summary: OPERATING_SUMMARY, rows: OPERATING_ROWS, analysis: true,
        projected: [
            { rank: 1, uid: 'MS4wLjABAAAA-made-up-uid-1', name: '测试达人1', level: 'L1', category: '测试类目', area: '测试地区', payOrderChange: '1.234567', rise: true, payOrderCnt: null, payOrderAmount: null, dataVisibleStatus: 2 },
            { rank: 2, uid: 'MS4wLjABAAAA-made-up-uid-2', name: '测试达人2', level: 'L2', category: '测试类目', area: '测试地区', payOrderChange: '0.500000', rise: false, payOrderCnt: '12', payOrderAmount: '￥123.45', dataVisibleStatus: 1 },
        ],
    },
    'data-content': {
        summaryPath: '/pc/api/operation/getContentAssetData', authorsPath: '/pc/api/operation/getContentAssetList',
        summaryQuery: { media_type: '0', time_range: '2', trend_type: '1,2' },
        authorsQuery: { media_type: '0', time_range: '2', trend_type: '1,2', type: '1' },
        summary: CONTENT_SUMMARY, rows: CONTENT_ROWS, analysis: false,
        projected: [
            { rank: 1, uid: 'MS4wLjABAAAA-made-up-uid-1', name: '测试达人1', level: 'L1', category: '测试类目', area: '测试地区', payOrderAmount: null, coopContentCnt: '3', coopContent: { live: '1', video: '1', artcVideo: '1' }, interestedUserCnt: '120', estimatedCosFee: '￥1,234', dataVisibleStatus: 2 },
            { rank: 2, uid: 'MS4wLjABAAAA-made-up-uid-2', name: '测试达人2', level: 'L2', category: '测试类目', area: '测试地区', payOrderAmount: '￥99.00', coopContentCnt: '0', coopContent: { live: '0', video: '0', artcVideo: '0' }, interestedUserCnt: '0', estimatedCosFee: '￥0', dataVisibleStatus: 1 },
        ],
    },
    'data-user': {
        summaryPath: '/pc/api/operation/getUserAssetData', authorsPath: '/pc/api/operation/getUserAssetList',
        summaryQuery: { media_type: '0', time_range: '2', trend_type: '1,2' },
        authorsQuery: { media_type: '0', time_range: '2', trend_type: '' },
        summary: USER_SUMMARY, rows: USER_ROWS, analysis: false,
        projected: [
            { rank: 1, uid: 'MS4wLjABAAAA-made-up-uid-1', name: '测试达人1', level: 'L1', category: '测试类目', area: '测试地区', potentialUserCnt: '120', newUserCnt: '12', loyalUserCnt: '3' },
            { rank: 2, uid: 'MS4wLjABAAAA-made-up-uid-2', name: '测试达人2', level: 'L2', category: '测试类目', area: '测试地区', potentialUserCnt: '0', newUserCnt: '0', loyalUserCnt: '0' },
        ],
    },
};

// The columns every captured author row carried besides author_info (the row contract of authorPage; written out here on purpose:
// the test states the contract and the code has to meet it). author_info itself carried these four next to a non-empty uid.
SPECS['data-operating'].columns = ['pay_order_change', 'rise', 'pay_order_cnt', 'pay_order_amount', 'data_visible_status'];
SPECS['data-content'].columns = ['pay_order_amount', 'coop_content_cnt', 'interested_user_cnt', 'estimated_cos_fee', 'data_visible_status'];
SPECS['data-user'].columns = ['potential_user_cnt', 'new_user_cnt', 'loyal_user_cnt'];
const INFO_KEYS = ['name', 'level', 'category', 'area'];

/** A handler answering each endpoint of `spec` (summary, authors) with the given answers. */
const answering = (spec, { summary = spec.summary, authors = envelope({ author_list: spec.rows }) } = {}) => (req) => (pathOf(req) === spec.summaryPath ? summary : pathOf(req) === spec.authorsPath ? authors : { st: 404, code: 404, msg: 'unexpected path' });

for (const [command, spec] of Object.entries(SPECS)) {
    test(`${command}: two GET requests with the page's query, in the page's key order, and no page-SDK keys`, async () => {
        const fake = fakeTransport(answering(spec));
        const r = await run(command, [], fake);
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(fake.sent.map((q) => `${q.method} ${pathOf(q)}`), [`GET ${spec.summaryPath}`, `GET ${spec.authorsPath}`]);
        assert.deepEqual(queryOf(fake.sent[0]), spec.summaryQuery);
        assert.deepEqual([...new URL(fake.sent[0].url).searchParams.keys()], Object.keys(spec.summaryQuery));
        assert.deepEqual(queryOf(fake.sent[1]), spec.authorsQuery);
        assert.deepEqual([...new URL(fake.sent[1].url).searchParams.keys()], Object.keys(spec.authorsQuery));
        for (const q of fake.sent) {
            assert.equal(q.body, null);
            for (const key of ['a_bogus', 'verifyFp', 'fp', 'msToken']) assert.equal(new URL(q.url).searchParams.has(key), false, `${key} is added by the page, not by us`);
        }
        const res = r.json();
        assert.equal(res.command, command);
        assert.equal(res.view, 'all');
        assert.deepEqual(res.timeRange, { code: '2', label: '近7天' });
        assert.deepEqual(res.requests, { summary: spec.summaryQuery, authors: spec.authorsQuery });
    });

    test(`${command}: the authors ranking is projected in the platform's order with rank = position; hidden values are null; the avatar URL is not there`, async () => {
        const r = await run(command, ['--view', 'authors'], fakeTransport(answering(spec)));
        assert.equal(r.code, 0, r.err);
        const res = r.json();
        assert.equal(res.summary, undefined, 'a single view asks a single endpoint');
        assert.deepEqual(res.authors.rows, spec.projected);
        assert.equal(res.authors.returned, 2);
        assert.equal(res.authors.reportedTotal, 0, 'the platform\'s total is reported as sent (0 next to two rows), not used as a count');
        assert.equal(res.authors.complete, null, 'no paging parameter, so no claim that the ranking is complete');
        assert.equal(res.authors.total, null, 'no total is claimed either: the platform\'s is not a count');
        assert.equal(res.authors.pages, 1);
        assert.doesNotMatch(r.out, /SECRET|avatar/, 'the signed avatar URL is left out');
    });

    test(`${command}: the summary keeps display values as sent (unit next to the value), trends in the platform's order with dates`, async () => {
        const fake = fakeTransport(answering(spec));
        const r = await run(command, ['--view', 'summary'], fake);
        assert.equal(r.code, 0, r.err);
        assert.equal(fake.sent.length, 1);
        assert.equal(pathOf(fake.sent[0]), spec.summaryPath);
        const res = r.json();
        assert.equal(res.authors, undefined);
        const data = spec.summary.data;
        assert.deepEqual(res.summary.cards, data.item_list.map((c) => ({ type: c.type, name: c.name, value: c.value, unit: c.unit, change: c.change, rise: c.rise, hover: c.hover })));
        assert.deepEqual(res.summary.trends[0].items.map((i) => [i.time, i.date, i.num]).slice(0, 2), [
            ['20260927', '2026-09-27', data.trend_list[0].items[0].num], ['20260921', '2026-09-21', data.trend_list[0].items[1].num],
        ]);
        assert.equal(res.summary.trends[0].trendType, data.trend_list[0].trend_type);
        assert.deepEqual(res.period, { start: command === 'data-operating' ? '2026-09-21' : '2026-09-20', end: '2026-09-27', raw: data.period });
        if (spec.analysis) {
            assert.deepEqual(res.summary.analysis.soldProductRatio, { value: '0.058333', level: '中', rise: true, change: '1.50%', overstep: '超过10%同行', suggestion: '测试建议' });
            assert.deepEqual(Object.keys(res.summary.analysis), ['soldProductRatio', 'productRefundRate', 'avgCosRatio']);
            assert.equal(res.summary.analysis.productRefundRate.change, '-');
        } else {
            assert.equal(res.summary.analysis, undefined);
        }
        // Nothing is converted or summed: a "万" card stays a display string with its unit next to it.
        const wan = data.item_list.find((c) => c.unit === '万');
        if (wan) {
            const got = res.summary.cards.find((c) => c.name === wan.name);
            assert.equal(got.value, wan.value);
            assert.equal(typeof got.value, 'string');
            assert.equal(got.unit, '万');
        }
    });

    test(`${command}: a legitimate empty answer is an empty listing, not a failure`, async () => {
        const empty = answering(spec, { summary: envelope({ item_list: [], trend_list: [], period: ['20260920', '20260927'], ...(spec.analysis ? { analysis_data: {} } : {}) }), authors: envelope({ author_list: [] }) });
        const r = await run(command, [], fakeTransport(empty));
        assert.equal(r.code, 0, r.err);
        const res = r.json();
        assert.deepEqual(res.summary.cards, []);
        assert.deepEqual(res.summary.trends, []);
        assert.deepEqual(res.authors.rows, []);
        assert.equal(res.authors.returned, 0);
    });

    test(`${command}: an answer that is not the captured shape is SCHEMA_MISMATCH (exit 1), never "no data"`, async () => {
        const rows = spec.rows;
        const authorBad = {
            'list missing': envelope({}),
            'list is an object': envelope({ author_list: { rows } }),
            'list is null': envelope({ author_list: null }),
            'data is null': envelope(null),
            'row has no author_info': envelope({ author_list: [{ ...rows[1], author_info: undefined }] }),
            'row has no uid': envelope({ author_list: [rows[0], { ...rows[1], author_info: { ...rows[1].author_info, uid: '' } }] }),
            'row is not an object': envelope({ author_list: ['x'] }),
            'total missing': { st: 0, code: 0, msg: '', data: { author_list: rows } },
            'total is text': envelope({ author_list: rows }, { total: 'many' }),
            'total negative': envelope({ author_list: rows }, { total: -1 }),
        };
        for (const [label, body] of Object.entries(authorBad)) {
            const fake = fakeTransport(answering(spec, { authors: body }));
            const r = await run(command, ['--view', 'authors'], fake);
            assert.equal(r.code, 1, `${label}: ${r.err}`);
            assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
            assert.equal(r.out, '', `${label}: nothing is printed as a result`);
            assert.equal(fake.sent.length, 1, `${label}: one request, no retry`);
        }
        const d = spec.summary.data;
        const summaryBad = {
            'item_list missing': envelope({ ...d, item_list: undefined }),
            'item_list is an object': envelope({ ...d, item_list: { cards: d.item_list } }),
            'card has no type': envelope({ ...d, item_list: [{ ...d.item_list[0], type: undefined }] }),
            'card has no value': envelope({ ...d, item_list: [{ ...d.item_list[0], value: undefined }] }),
            'trend_list missing': envelope({ ...d, trend_list: undefined }),
            'trend items is an object': envelope({ ...d, trend_list: [{ ...d.trend_list[0], items: {} }] }),
            'trend item has no time': envelope({ ...d, trend_list: [{ ...d.trend_list[0], items: [{ num: '1' }] }] }),
            'period missing': envelope({ ...d, period: undefined }),
            'period is one end only': envelope({ ...d, period: ['20260927'] }),
            'period is an object': envelope({ ...d, period: { start: '20260920' } }),
            'data is null': envelope(null),
            ...(spec.analysis ? {
                'analysis_data missing': envelope({ ...d, analysis_data: undefined }),
                'analysis block has no val': envelope({ ...d, analysis_data: { ...d.analysis_data, avg_cos_ratio: { level: '中' } } }),
            } : {}),
        };
        for (const [label, body] of Object.entries(summaryBad)) {
            const fake = fakeTransport(answering(spec, { summary: body }));
            const r = await run(command, ['--view', 'summary'], fake);
            assert.equal(r.code, 1, `${label}: ${r.err}`);
            assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
            assert.equal(r.out, '', label);
        }
        // The wording names what is wrong.
        assert.match((await run(command, ['--view', 'authors'], fakeTransport(answering(spec, { authors: authorBad['list missing'] })))).err, /"author_list" is missing, not a list/);
        assert.match((await run(command, ['--view', 'authors'], fakeTransport(answering(spec, { authors: authorBad['row has no uid'] })))).err, /row 1 of "author_list" has no author_info.uid/);
        assert.match((await run(command, ['--view', 'summary'], fakeTransport(answering(spec, { summary: summaryBad['item_list is an object'] })))).err, /"item_list" is an object, not a list/);
    });

    test(`${command}: a ranking row that lacks a column every captured row carried is SCHEMA_MISMATCH, never a row of nulls; null and "" are values; extra keys are not a problem`, async () => {
        const authors = (change) => { const rows = clone(spec.rows); change(rows[1]); return envelope({ author_list: rows }); };
        const ask = (body, flags = []) => { const fake = fakeTransport(answering(spec, { authors: body })); return run(command, ['--view', 'authors', ...flags], fake).then((r) => ({ ...r, fake })); };
        for (const key of spec.columns) {
            const r = await ask(authors((row) => { delete row[key]; }));
            assert.equal(r.code, 1, `${key}: ${r.err}`);
            assert.match(r.err, /\[SCHEMA_MISMATCH\]/, key);
            assert.match(r.err, new RegExp(`row 1 of "author_list" has no "${key}"`), key);
            assert.equal(r.out, '', `${key}: nothing is printed as a result`);
            assert.equal(r.fake.sent.length, 1, `${key}: one request, no retry`);
        }
        for (const key of INFO_KEYS) {
            const r = await ask(authors((row) => { delete row.author_info[key]; }));
            assert.equal(r.code, 1, `author_info.${key}: ${r.err}`);
            assert.match(r.err, new RegExp(`row 1 of "author_list" has no "author_info.${key}"`), key);
            assert.equal(r.out, '', key);
        }
        // --raw is checked as well: it only skips the projection
        assert.equal((await ask(authors((row) => { delete row[spec.columns[0]]; }), ['--raw'])).code, 1);
        // a renamed set of columns is one error naming them, not a row of nulls
        const renamed = await ask(envelope({ author_list: [{ author_info: spec.rows[0].author_info, renamed_cnt: '3' }] }));
        assert.equal(renamed.code, 1);
        assert.match(renamed.err, /\[SCHEMA_MISMATCH\].*row 0 of "author_list" has no "/);
        // a key that is there with a null value is a value; "" is what a hidden row carries
        const nulls = authors((row) => { for (const key of spec.columns) row[key] = null; row.extra_platform_key = { keep: true }; });
        const ok = await ask(nulls);
        assert.equal(ok.code, 0, ok.err);
        for (const key of spec.columns) assert.equal(ok.json().authors.rows[1][common.camel(key)], null, key);
        assert.equal(ok.json().authors.rows[1].uid, spec.rows[1].author_info.uid);
        const kept = await ask(nulls, ['--raw']);
        assert.deepEqual(kept.json().authors.rows[1].extra_platform_key, { keep: true }, 'an extra key is kept by --raw and never a problem');
    });

    test(`${command}: the transport it opens is closed on success and on every kind of failure; a usage error opens none`, async () => {
        const cases = [
            ['success', answering(spec)],
            ['authors schema mismatch', answering(spec, { authors: envelope({ author_list: 'x' }) })],
            ['authors row without a column', answering(spec, { authors: envelope({ author_list: [{ author_info: spec.rows[0].author_info }] }) })],
            ['summary schema mismatch', answering(spec, { summary: envelope(null) })],
            ['platform error', () => ({ st: 100, code: 100, msg: '暂无权限', data: null })],
            ['login answer', () => ({ st: 10008, code: 10008, msg: '登录信息已失效，请重新登录~' })],
            ['empty body', () => ''],
        ];
        for (const [label, handler] of cases) {
            const fake = fakeTransport(handler);
            const r = await run(command, [], fake);
            assert.equal(r.code === 0, label === 'success', `${label}: ${r.err}`);
            assert.deepEqual([fake.state.made, fake.state.closed], [1, 1], label);
        }
        const usage = fakeTransport(() => { throw new Error('must not send'); });
        assert.equal((await run(command, ['--view', 'everything'], usage)).code, 2);
        assert.deepEqual([usage.state.made, usage.state.closed], [0, 0]);
    });

    test(`${command}: a platform business error keeps its code and words (exit 1); a login answer is exit 77`, async () => {
        const fake = fakeTransport(() => ({ st: 100, code: 100, msg: '暂无权限', data: null }));
        const err = await run(command, [], fake);
        assert.equal(err.code, 1);
        assert.match(err.err, /\[PLATFORM_ERROR\].*code 100 — 暂无权限/);
        assert.equal(fake.sent.length, 1, 'the first failing request stops the run: no second request');
        const login = await run(command, [], fakeTransport(() => ({ st: 10008, code: 10008, msg: '登录信息已失效，请重新登录~' })));
        assert.equal(login.code, 77);
        assert.match(login.err, /\[SESSION_EXPIRED\]/);
        assert.equal(login.out, '');
    });

    test(`${command}: the endpoints take no paging, so exactly one request per view and no paging options`, async () => {
        for (const [view, n] of [['summary', 1], ['authors', 1], ['all', 2]]) {
            const fake = fakeTransport(answering(spec));
            const r = await run(command, ['--view', view], fake);
            assert.equal(r.code, 0, r.err);
            assert.equal(fake.sent.length, n, view);
        }
        for (const flag of [['--page-size', '10'], ['--limit', '5'], ['--max-pages', '2']]) {
            const fake = fakeTransport(() => { throw new Error('must not send'); });
            const r = await run(command, flag, fake);
            assert.equal(r.code, 2, flag.join(' '));
            assert.match(r.err, /unknown option/);
            assert.equal(fake.sent.length, 0);
        }
    });

    test(`${command}: usage errors happen before any request`, async () => {
        const cases = [
            [['--view', 'everything'], new RegExp(`--view must be summary, authors, all`)],
            [['--view', ''], /--view must be summary, authors, all/],
            [['--time-range', '3'], /unknown option --time-range/],
            [['--transport', 'carrier-pigeon'], /--transport must be one of: page, http/],
        ];
        for (const [argv, message] of cases) {
            const fake = fakeTransport(() => { throw new Error('must not send'); });
            const r = await run(command, argv, fake);
            assert.equal(r.code, 2, argv.join(' '));
            assert.match(r.err, message, argv.join(' '));
            assert.equal(fake.sent.length, 0, `${argv.join(' ')}: nothing was sent`);
            assert.equal(fake.state.made, 0, `${argv.join(' ')}: no transport was opened`);
        }
    });

    test(`${command}: --raw keeps the platform's answer for the summary and its rows for the ranking`, async () => {
        const r = await run(command, ['--raw'], fakeTransport(answering(spec)));
        assert.equal(r.code, 0, r.err);
        const res = r.json();
        assert.deepEqual(res.summary, { response: spec.summary });
        assert.deepEqual(res.authors.rows, spec.rows);
        assert.equal(res.authors.rows[0].author_info.avatar.includes('SECRET'), true, 'raw is the platform\'s row, avatar included');
        assert.equal(res.authors.rows[0].rank, undefined);
    });

    test(`${command}: help states the window, the units and what was not verified`, async () => {
        const r = await run(command, ['--help']);
        assert.equal(r.code, 0);
        assert.match(r.out, new RegExp(`^dy buyin ${command} — .*\\(read only\\)`));
        assert.match(r.out, /--transport <t>/);
        assert.match(r.out, /近7天/);
        assert.match(r.out, /Not verified:/);
        assert.match(r.out, /An empty authors list means/);
    });
}

test('data-content: coop_content_extra, on every captured author row, is required as an object with its three counts; a retyped one is a mismatch, never coopContent: null', async () => {
    const spec = SPECS['data-content'];
    const authors = (change) => { const rows = clone(spec.rows); change(rows[0]); return envelope({ author_list: rows }); };
    const cases = [
        ['a text', (row) => { row.coop_content_extra = 'x'; }, /has "coop_content_extra" as a string, not an object/],
        ['an array', (row) => { row.coop_content_extra = []; }, /has "coop_content_extra" as a list, not an object/],
        ['null', (row) => { row.coop_content_extra = null; }, /has "coop_content_extra" as null, not an object/],
        ['missing', (row) => { delete row.coop_content_extra; }, /has no "coop_content_extra" object/],
        ['without its video count', (row) => { delete row.coop_content_extra.coop_content_cnt_video; }, /has no "coop_content_extra.coop_content_cnt_video"/],
        ['without any count', (row) => { row.coop_content_extra = {}; }, /has no "coop_content_extra.coop_content_cnt_live", "coop_content_extra.coop_content_cnt_video", "coop_content_extra.coop_content_cnt_artc_video"/],
    ];
    for (const [label, change, message] of cases) {
        for (const flags of [[], ['--raw']]) {
            const name = `${label} ${flags.join(' ')}`.trim();
            const fake = fakeTransport(answering(spec, { authors: authors(change) }));
            const r = await run('data-content', ['--view', 'authors', ...flags], fake);
            assert.equal(r.code, 1, `${name}: ${r.err}`);
            assert.match(r.err, /\[SCHEMA_MISMATCH\]/, name);
            assert.match(r.err, /row 0 of "author_list"/, name);
            assert.match(r.err, message, name);
            assert.equal(r.out, '', name);
            assert.equal(fake.sent.length, 1, name);
            assert.deepEqual([fake.state.made, fake.state.closed], [1, 1], name);
        }
    }
    // counts that are there with null values are values
    const nulls = authors((row) => { row.coop_content_extra = { coop_content_cnt_live: null, coop_content_cnt_video: null, coop_content_cnt_artc_video: null }; });
    const ok = await run('data-content', ['--view', 'authors'], fakeTransport(answering(spec, { authors: nulls })));
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual(ok.json().authors.rows[0].coopContent, { live: null, video: null, artcVideo: null });
});

// ---- HTTP: the same requests through fetch; whether 百应 answers these endpoints unsigned has not been tried live ----

test('data-operating over HTTP: the same two requests through fetch, cookies from the session, no page signature', async () => {
    const spec = SPECS['data-operating'];
    const file = sessionAt(['buyin']);
    const fetch = fakeFetch(({ url }) => (url.pathname === spec.summaryPath ? spec.summary : envelope({ author_list: spec.rows })));
    const r = await runHttp(['buyin', 'data-operating', '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    assert.equal(fetch.calls.length, 2);
    assert.deepEqual(fetch.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`), [`GET ${spec.summaryPath}`, `GET ${spec.authorsPath}`]);
    assert.deepEqual(Object.fromEntries(new URL(fetch.calls[0].url).searchParams), spec.summaryQuery);
    assert.deepEqual(Object.fromEntries(new URL(fetch.calls[1].url).searchParams), spec.authorsQuery);
    for (const c of fetch.calls) {
        assert.equal(new URL(c.url).origin, 'https://buyin.jinritemai.com');
        assert.equal(c.body, undefined);
        assert.match(c.headers.cookie, /sessionid=FAKE-SESSION-VALUE/);
    }
    const res = r.json();
    assert.equal(res.transport.kind, 'http');
    assert.equal(res.transport.pageSignature, false);
    assert.equal(res.transport.platformRequests, 2);
    assert.doesNotMatch(r.out + r.err, /FAKE-SESSION-VALUE/);
});

for (const command of Object.keys(SPECS)) {
    test(`${command} over HTTP: a 200 with an empty body is SCHEMA_MISMATCH with exactly one request, not "no data"`, async () => {
        const file = sessionAt(['buyin']);
        const fetch = fakeFetch(() => new Response('', { status: 200 }));
        const r = await runHttp(['buyin', command, '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
        assert.equal(r.code, 1);
        assert.match(r.err, /\[SCHEMA_MISMATCH\].*not JSON \(HTTP 200, 0 bytes\)/);
        assert.match(r.err, /empty 200 is how 百应 answers a request without the page signature/);
        assert.match(r.err, /--transport page/);
        assert.equal(r.out, '', 'nothing is printed as a result: the summary is not shown either');
        assert.equal(fetch.calls.length, 1, 'no retry, no second endpoint, no fallback to the page');
    });
}

// ====================================================================================================================
// data-selection: seven views, one request each (book asks the square first)
// ====================================================================================================================

const NOW = () => Date.parse('2026-09-28T04:00:00Z'); // 2026-09-28 12:00 in Beijing, the capture day

const DAYS = ['20260921', '20260922', '20260923', '20260924', '20260925', '20260926', '20260927'];
const chartCol = (values) => DAYS.map((date, i) => ({ date, v: values[i] }));
const SQUARE = envelope({
    show_cnt_element: { cnt: 100, change: 1234 }, click_cnt_element: { cnt: 20, change: -5 }, pick_cnt_element: { cnt: 3, change: 0 },
    publish_content_cnt_element: { cnt: 0, change: 0 }, sale_content_cnt_element: { cnt: 0, change: 0 }, gmv_element: { cnt: 0, change: 0 },
    chart: DAYS.map((date, i) => ({
        show_cnt: [10, 10, 10, 10, 20, 20, 20][i], click_cnt: [3, 3, 3, 3, 3, 3, 2][i], pick_cnt: [1, 0, 0, 0, 1, 0, 1][i],
        publish_content_cnt: 0, sale_content_cnt: 0, gmv: 0, date,
    })),
    industry_id: 4, industry_name: '测试行业', gmv_level: 2,
});
const OVERVIEW = envelope({
    items: [
        { name: '投放商品数', value: '120', unit: '', overstep: '超过1%同行', rise: false, change: '-2.00%', hover: '测试说明', type: 0 },
        { name: '商品曝光次数', value: '1,000', unit: '', overstep: '超过50%同行', rise: true, change: '-', hover: '测试说明', type: 1 },
    ],
    period: ['20260920', '20260927'], latest_time: '20260927', main_industry_id: '4',
});
const TREND = envelope({
    lines: [
        { name: '', trend_type: 0, items: [{ time: '20260927', num: 5 }, { time: '20260921', num: 1 }, { time: '20260922', num: 0 }] },
        { name: '', trend_type: 1, items: [{ time: '20260927', num: 2 }, { time: '20260921', num: 7 }] },
    ],
    period: null,
});
const DIAGNOSE = envelope({
    selection_diagnose: {
        type: 0,
        bar_items: [{ name: '测试维度', value: '12', compare_value: '8', index: 0 }, { name: '测试维度二', value: '0', compare_value: '0', index: 1 }],
        area_items: [{ name: '测试区域', value: '1.20%', merchant_compare: '10%', self_compare: '-', trend: true, hover: '测试说明', desc: 'middle' }],
    },
    period: null,
});
const FLOW = envelope({
    selection_flow_diagnose: {
        suggestions: [
            { name: '1', product: [{ name: '测试商品1', img: 'https://example.invalid/img.jpg?sig=SECRET', product_id: '1000000000000000001' }, { name: '测试商品2', img: 'x', product_id: '1000000000000000002' }], action: [{ tag: '去优化', tip: '测试建议', href: '2' }] },
            { name: '2', product: [], action: [] },
        ],
    },
    period: null,
});
const COMPARE = envelope({
    selection_merchant_compare: {
        bar: [{ compare_item: '1', items: [{ date: '09/20', item: { name: '投放商品数', tip_hover: '', value: '12', compare_value: '3' } }, { date: '09/21', item: { name: '投放商品数', tip_hover: '', value: '13', compare_value: '0' } }] }],
        detail: { items: [{ name: '投放商品数', tip_hover: '测试说明', value: '12', compare_value: '' }] },
    },
    period: null,
});
const shop = (n, over = {}) => ({
    id: String(100000000 + n), name: `测试店铺${n}`, category: '测试类目', shop_logo: `https://example.invalid/logo${n}.jpg?sig=SECRET`, rank: String(n), change: n === 2 ? 5 : 0, exp_index: 100 - n,
    url: `https://example.invalid/shop${n}?sig=SECRET`, ...(n === 2 ? { up_down: true } : {}), ...over,
});
const OWN = { id: '100000999', name: '测试自营店', category: '测试类目', up_down: true, shop_logo: 'https://example.invalid/own.jpg', rank: '20481', change: 25, exp_index: 5, url: 'https://example.invalid/own' };
const bookAnswer = (shops, { hasMore = false, lists, own = OWN } = {}) => envelope({ book: lists ?? [{ type: 0, shops }], book_detail: own, HasMore: hasMore });

const SELECTION = { getSelectionSquareDataOverview: SQUARE, overview: OVERVIEW, trend: TREND, 'model-0': DIAGNOSE, 'model-1': FLOW, 'model-2': COMPARE, book: bookAnswer([shop(1), shop(2)]) };
const keyOf = (req) => { const u = new URL(req.url); return u.pathname.endsWith('/model') ? `model-${u.searchParams.get('data_module')}` : u.pathname.split('/').pop(); };
const selecting = (over = {}) => (req) => ({ ...SELECTION, ...over }[keyOf(req)] ?? { st: 404, code: 404, msg: 'unexpected path' });

const SELECTION_VIEWS = {
    square: { key: 'getSelectionSquareDataOverview', path: '/api/selectionSquareData/getSelectionSquareDataOverview', query: { cycle_time: '2', start_time: '', end_time: '' } },
    overview: { key: 'overview', path: '/pc/api/operation/overview', query: { time_range: '2', data_type: '0' } },
    trend: { key: 'trend', path: '/pc/api/operation/trend', query: { time_range: '2', trend_type: '0,1', data_type: '0' } },
    diagnose: { key: 'model-0', path: '/pc/api/operation/model', query: { time_range: '2', data_module: '0' } },
    flow: { key: 'model-1', path: '/pc/api/operation/model', query: { time_range: '2', data_module: '1' } },
    compare: { key: 'model-2', path: '/pc/api/operation/model', query: { time_list: '20260920,20260926', data_module: '2' } },
};

test('data-selection: each view sends exactly the query its captured request had (GET, no body, no page-SDK keys), one request', async () => {
    for (const [view, spec] of Object.entries(SELECTION_VIEWS)) {
        const fake = fakeTransport(selecting());
        const r = await run('data-selection', ['--view', view], fake, { now: NOW });
        assert.equal(r.code, 0, `${view}: ${r.err}`);
        assert.equal(fake.sent.length, 1, view);
        const req = fake.sent[0];
        assert.equal(req.method, 'GET');
        assert.equal(req.body, null);
        assert.equal(pathOf(req), spec.path, view);
        assert.deepEqual(queryOf(req), spec.query, view);
        assert.deepEqual([...new URL(req.url).searchParams.keys()], Object.keys(spec.query), `${view}: the page's key order`);
        assert.equal(r.json().requests[view] !== undefined, true);
        assert.deepEqual(r.json().requests[view], spec.query);
        assert.deepEqual(r.json().timeRange, { code: '2', label: '近7天' });
    }
    // The default view is the square.
    const fake = fakeTransport(selecting());
    const r = await run('data-selection', [], fake, { now: NOW });
    assert.equal(r.json().view, 'square');
    assert.equal(fake.sent.length, 1);
});

test('data-selection: compare sends the page\'s 同行对比 window, 8 to 2 days before today in Beijing time, from the injected clock', async () => {
    assert.equal(selection.compareTimeList('2026-09-28'), '20260920,20260926');
    assert.equal(selection.compareTimeList('2026-03-02'), '20260222,20260228', 'month ends are calendar arithmetic');
    assert.equal(selection.compareTimeList('2028-03-02'), '20280223,20280229', '2028 is a leap year: 02-29 exists');
    // 2026-09-28T16:30:00Z is 2026-09-29 00:30 in Beijing: the window moves with the Beijing date, not the UTC one.
    const fake = fakeTransport(selecting());
    const r = await run('data-selection', ['--view', 'compare'], fake, { now: () => Date.parse('2026-09-28T16:30:00Z') });
    assert.equal(r.code, 0, r.err);
    assert.equal(queryOf(fake.sent[0]).time_list, '20260921,20260927');
});

test('data-selection: square, overview, trend, diagnose, flow and compare are projected as documented (cards as sent, no pictures, "" compare values null)', async () => {
    const res = async (view) => (await run('data-selection', ['--view', view], fakeTransport(selecting()), { now: NOW })).json()[view];
    const sq = await res('square');
    assert.deepEqual(sq.industry, { id: 4, name: '测试行业' });
    assert.equal(sq.gmvLevel, 2);
    assert.deepEqual(sq.cards, {
        show: { cnt: 100, change: 1234 }, click: { cnt: 20, change: -5 }, pick: { cnt: 3, change: 0 },
        publishContent: { cnt: 0, change: 0 }, saleContent: { cnt: 0, change: 0 }, gmv: { cnt: 0, change: 0 },
    });
    assert.equal(sq.chart.length, 7);
    assert.deepEqual(sq.chart[0], { date: '2026-09-21', day: '20260921', showCnt: 10, clickCnt: 3, pickCnt: 1, publishContentCnt: 0, saleContentCnt: 0, gmv: 0 });
    // The window totals equal the sums of the chart columns in the platform's answer (as they did in the capture), and stay as sent.
    assert.equal(sq.chart.reduce((n, d) => n + d.showCnt, 0), sq.cards.show.cnt);

    const ov = await res('overview');
    assert.deepEqual(ov.cards[0], { type: 0, name: '投放商品数', value: '120', unit: '', change: '-2.00%', rise: false, overstep: '超过1%同行', hover: '测试说明' });
    assert.equal(ov.cards[1].value, '1,000', 'display strings are not converted');
    assert.deepEqual(ov.period, { start: '2026-09-20', end: '2026-09-27', raw: ['20260920', '20260927'] });
    assert.deepEqual(ov.latestTime, { date: '2026-09-27', raw: '20260927' });
    assert.equal(ov.mainIndustryId, '4');

    const tr = await res('trend');
    assert.deepEqual(tr.lines[0], {
        trendType: 0, name: null,
        items: [{ time: '20260927', date: '2026-09-27', num: 5 }, { time: '20260921', date: '2026-09-21', num: 1 }, { time: '20260922', date: '2026-09-22', num: 0 }],
    });

    const dg = await res('diagnose');
    assert.deepEqual(dg, {
        type: 0,
        bars: [{ index: 0, name: '测试维度', value: '12', compareValue: '8' }, { index: 1, name: '测试维度二', value: '0', compareValue: '0' }],
        areas: [{ name: '测试区域', value: '1.20%', merchantCompare: '10%', selfCompare: '-', trend: true, desc: 'middle', hover: '测试说明' }],
    });

    const fl = await run('data-selection', ['--view', 'flow'], fakeTransport(selecting()), { now: NOW });
    assert.deepEqual(fl.json().flow.suggestions[0], {
        name: '1', products: [{ productId: '1000000000000000001', name: '测试商品1' }, { productId: '1000000000000000002', name: '测试商品2' }], actions: [{ tag: '去优化', tip: '测试建议', href: '2' }],
    });
    assert.deepEqual(fl.json().flow.suggestions[1], { name: '2', products: [], actions: [] });
    assert.doesNotMatch(fl.out, /SECRET|img/, 'the picture URL is left out');

    const cp = await res('compare');
    assert.deepEqual(cp.bars[0].items[0], { date: '09/20', name: '投放商品数', tipHover: null, value: '12', compareValue: '3' });
    assert.equal(cp.bars[0].items[1].compareValue, '0', 'a real 0 stays 0');
    assert.deepEqual(cp.detail[0], { name: '投放商品数', tipHover: '测试说明', value: '12', compareValue: null });
});

test('data-selection: book asks the square first, then ranks within its industry and level with the page\'s key order', async () => {
    const fake = fakeTransport(selecting());
    const r = await run('data-selection', ['--view', 'book'], fake, { now: NOW });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map((q) => pathOf(q)), ['/api/selectionSquareData/getSelectionSquareDataOverview', '/pc/api/operation/book']);
    const book = fake.sent[1];
    assert.equal(book.method, 'GET');
    assert.deepEqual([...new URL(book.url).searchParams.keys()], ['time_range', 'Page', 'PageSize', 'type', 'main_industry_id', 'level']);
    assert.deepEqual(queryOf(book), { time_range: '2', Page: '1', PageSize: '10', type: '0', main_industry_id: '4', level: '2' });
    const res = r.json();
    assert.deepEqual(res.requests.square, { cycle_time: '2', start_time: '', end_time: '' });
    assert.equal(res.square, undefined, 'the square was asked for its industry only and is not part of a book result');
    assert.deepEqual(res.book.rows, [
        { id: '100000001', name: '测试店铺1', category: '测试类目', rank: '1', change: 0, expIndex: 99, upDown: null },
        { id: '100000002', name: '测试店铺2', category: '测试类目', rank: '2', change: 5, expIndex: 98, upDown: true },
    ]);
    assert.deepEqual(res.book.own, { id: '100000999', name: '测试自营店', category: '测试类目', rank: '20481', change: 25, expIndex: 5, upDown: true });
    assert.equal(res.book.reportedTotal, 0);
    assert.equal(res.book.total, null, 'the platform\'s total is 0 and not a count: no total is claimed');
    assert.equal(res.book.returned, 2);
    assert.equal(res.book.complete, true, 'HasMore was false');
    assert.doesNotMatch(r.out, /SECRET|logo|example\.invalid/, 'logo and shop URLs are left out');
});

/** A ranking of `total` shops, PageSize 10, HasMore until the last page. */
const ranking = (total) => (req) => {
    if (keyOf(req) === 'book') {
        const q = queryOf(req);
        const page = Number(q.Page);
        const from = (page - 1) * 10;
        const shops = Array.from({ length: Math.max(0, Math.min(10, total - from)) }, (_, i) => shop(from + i + 1));
        return bookAnswer(shops, { hasMore: from + shops.length < total });
    }
    return SELECTION[keyOf(req)];
};

test('data-selection: the ranking reads ten shops by default; --max-pages and --limit go on, HasMore false ends it (complete)', async () => {
    const one = fakeTransport(ranking(25));
    const a = await run('data-selection', ['--view', 'book'], one, { now: NOW });
    assert.equal(one.sent.length, 2, 'the square and one page');
    assert.equal(a.json().book.returned, 10);
    assert.equal(a.json().book.complete, false, 'HasMore was true');
    const many = fakeTransport(ranking(25));
    const b = await run('data-selection', ['--view', 'book', '--max-pages', '5'], many, { now: NOW });
    assert.equal(b.code, 0, b.err);
    assert.deepEqual(many.sent.filter((q) => keyOf(q) === 'book').map((q) => queryOf(q).Page), ['1', '2', '3']);
    assert.equal(b.json().book.returned, 25);
    assert.equal(b.json().book.pages, 3);
    assert.equal(b.json().book.complete, true);
    assert.equal(new Set(b.json().book.rows.map((s) => s.id)).size, 25);
    const limited = fakeTransport(ranking(100));
    const c = await run('data-selection', ['--view', 'book', '--limit', '15', '--max-pages', '9'], limited, { now: NOW });
    assert.equal(limited.sent.filter((q) => keyOf(q) === 'book').length, 2, '15 shops need two pages of 10');
    assert.equal(c.json().book.returned, 15);
    assert.equal(c.json().book.complete, false);
    // A short page while HasMore is still true does not end the read, and does not make it complete.
    const shortPages = (req) => (keyOf(req) === 'book'
        ? (queryOf(req).Page === '1' ? bookAnswer([shop(1), shop(2)], { hasMore: true }) : bookAnswer([shop(3)], { hasMore: false }))
        : SELECTION[keyOf(req)]);
    const short = fakeTransport(shortPages);
    const d = await run('data-selection', ['--view', 'book', '--max-pages', '1'], short, { now: NOW });
    assert.equal(d.json().book.returned, 2);
    assert.equal(d.json().book.complete, false);
    const through = fakeTransport(shortPages);
    const e = await run('data-selection', ['--view', 'book', '--max-pages', '4'], through, { now: NOW });
    assert.equal(through.sent.filter((q) => keyOf(q) === 'book').length, 2, 'the short first page did not end the read; HasMore false on the second did');
    assert.deepEqual(e.json().book.rows.map((s) => s.id), ['100000001', '100000002', '100000003']);
    assert.equal(e.json().book.complete, true);
    // An empty page while HasMore says there is more ends the read without completing it.
    const dry = fakeTransport((req) => (keyOf(req) === 'book' ? (queryOf(req).Page === '1' ? bookAnswer([shop(1)], { hasMore: true }) : bookAnswer([], { hasMore: true })) : SELECTION[keyOf(req)]));
    const f = await run('data-selection', ['--view', 'book', '--max-pages', '5'], dry, { now: NOW });
    assert.equal(f.json().book.returned, 1);
    assert.equal(f.json().book.complete, false);
});

test('data-selection: a ranking page that repeats the first shop of an earlier page is refused; the same shop on two pages makes it incomplete', async () => {
    const same = fakeTransport((req) => (keyOf(req) === 'book' ? bookAnswer([shop(1), shop(2)], { hasMore: true }) : SELECTION[keyOf(req)]));
    const a = await run('data-selection', ['--view', 'book', '--max-pages', '3'], same, { now: NOW });
    assert.equal(a.code, 1);
    assert.match(a.err, /\[SCHEMA_MISMATCH\].*page 2 opens with the same first row as page 1/);
    assert.equal(a.out, '');
    const shifted = fakeTransport((req) => (keyOf(req) === 'book' ? (queryOf(req).Page === '1' ? bookAnswer([shop(1), shop(2)], { hasMore: true }) : bookAnswer([shop(3), shop(2)])) : SELECTION[keyOf(req)]));
    const b = await run('data-selection', ['--view', 'book', '--max-pages', '3'], shifted, { now: NOW });
    assert.equal(b.code, 0, b.err);
    assert.deepEqual(b.json().book.duplicateIds, ['100000002']);
    assert.equal(b.json().book.complete, false);
});

test('data-selection: book picks the list of the requested type; a missing list or no HasMore is SCHEMA_MISMATCH, a square without industry is NO_INDUSTRY before any ranking request', async () => {
    const lists = [{ type: 1, shops: [shop(7)] }, { type: 0, shops: [shop(1)] }];
    const ok = await run('data-selection', ['--view', 'book'], fakeTransport(selecting({ book: bookAnswer([], { lists }) })), { now: NOW });
    assert.deepEqual(ok.json().book.rows.map((s) => s.id), ['100000001']);
    const other = await run('data-selection', ['--view', 'book'], fakeTransport(selecting({ book: bookAnswer([], { lists: [{ type: 1, shops: [shop(7)] }] }) })), { now: NOW });
    assert.equal(other.code, 1);
    assert.match(other.err, /\[SCHEMA_MISMATCH\].*"book" has no list of type 0/);
    const noHasMore = envelope({ book: [{ type: 0, shops: [shop(1)] }], book_detail: OWN });
    assert.match((await run('data-selection', ['--view', 'book'], fakeTransport(selecting({ book: noHasMore })), { now: NOW })).err, /"HasMore" is not true\/false/);
    const noIndustry = fakeTransport(selecting({ getSelectionSquareDataOverview: { ...SQUARE, data: { ...SQUARE.data, industry_id: 0 } } }));
    const r = await run('data-selection', ['--view', 'book'], noIndustry, { now: NOW });
    assert.equal(r.code, 1);
    assert.match(r.err, /\[NO_INDUSTRY\].*industry_id is not positive.*no ranking request was sent/);
    assert.match(r.err, /not an empty ranking/);
    assert.equal(noIndustry.sent.length, 1, 'no ranking request without an industry');
});

test('data-selection: all reads the seven views once each, the square only once', async () => {
    const fake = fakeTransport(selecting());
    const r = await run('data-selection', ['--view', 'all'], fake, { now: NOW });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map(keyOf), ['getSelectionSquareDataOverview', 'overview', 'trend', 'model-0', 'model-1', 'model-2', 'book']);
    const res = r.json();
    assert.deepEqual(Object.keys(res).filter((k) => ['square', 'overview', 'trend', 'diagnose', 'flow', 'compare', 'book'].includes(k)), ['square', 'overview', 'trend', 'diagnose', 'flow', 'compare', 'book']);
    assert.deepEqual(Object.keys(res.requests), ['square', 'overview', 'trend', 'diagnose', 'flow', 'compare', 'book']);
    assert.equal(res.book.rows.length, 2);
    assert.equal(res.square.industry.id, 4);
});

test('data-selection: legitimate empty answers are empty results, not failures', async () => {
    const empty = {
        getSelectionSquareDataOverview: envelope({ ...SQUARE.data, chart: [] }),
        overview: envelope({ ...OVERVIEW.data, items: [] }),
        trend: envelope({ lines: [], period: null }),
        'model-0': envelope({ selection_diagnose: { type: 0, bar_items: [], area_items: [] }, period: null }),
        'model-1': envelope({ selection_flow_diagnose: { suggestions: [] }, period: null }),
        'model-2': envelope({ selection_merchant_compare: { bar: [], detail: { items: [] } }, period: null }),
        book: bookAnswer([]),
    };
    const r = await run('data-selection', ['--view', 'all'], fakeTransport(selecting(empty)), { now: NOW });
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual([res.square.chart, res.overview.cards, res.trend.lines, res.diagnose.bars, res.diagnose.areas, res.flow.suggestions, res.compare.bars, res.compare.detail, res.book.rows], [[], [], [], [], [], [], [], [], []]);
    assert.equal(res.book.returned, 0);
    assert.equal(res.book.complete, true);
});

test('data-selection: an answer that is not the captured shape is SCHEMA_MISMATCH (exit 1) for every view', async () => {
    const without = (obj, path) => { const c = JSON.parse(JSON.stringify(obj)); const segs = path.split('.'); let cur = c; for (const s of segs.slice(0, -1)) cur = cur[s]; delete cur[segs.at(-1)]; return c; };
    const put = (obj, path, value) => { const c = JSON.parse(JSON.stringify(obj)); const segs = path.split('.'); let cur = c; for (const s of segs.slice(0, -1)) cur = cur[s]; cur[segs.at(-1)] = value; return c; };
    const bad = {
        square: ['getSelectionSquareDataOverview', SQUARE, [
            without(SQUARE, 'data.gmv_element'), put(SQUARE, 'data.chart', {}), put(SQUARE, 'data.chart.0.date', undefined), put(SQUARE, 'data.chart.3.gmv', 'x'),
            without(SQUARE, 'data.industry_id'), put(SQUARE, 'data.gmv_level', null), put(SQUARE, 'data.show_cnt_element.cnt', '100'), put(SQUARE, 'data', null),
        ]],
        overview: ['overview', OVERVIEW, [without(OVERVIEW, 'data.items'), put(OVERVIEW, 'data.items', {}), put(OVERVIEW, 'data.items.0.type', undefined), put(OVERVIEW, 'data.period', {}), without(OVERVIEW, 'data.latest_time')]],
        trend: ['trend', TREND, [without(TREND, 'data.lines'), put(TREND, 'data.lines', {}), put(TREND, 'data.lines.0.items', {}), put(TREND, 'data.lines.0.trend_type', 'x')]],
        diagnose: ['model-0', DIAGNOSE, [without(DIAGNOSE, 'data.selection_diagnose'), put(DIAGNOSE, 'data.selection_diagnose.bar_items', {}), without(DIAGNOSE, 'data.selection_diagnose.area_items')]],
        flow: ['model-1', FLOW, [without(FLOW, 'data.selection_flow_diagnose'), without(FLOW, 'data.selection_flow_diagnose.suggestions'), put(FLOW, 'data.selection_flow_diagnose.suggestions.0.product', {}), put(FLOW, 'data.selection_flow_diagnose.suggestions.0.product.1.product_id', undefined)]],
        compare: ['model-2', COMPARE, [without(COMPARE, 'data.selection_merchant_compare'), without(COMPARE, 'data.selection_merchant_compare.bar'), put(COMPARE, 'data.selection_merchant_compare.bar.0.items', {}), put(COMPARE, 'data.selection_merchant_compare.detail', {})]],
        book: ['book', SELECTION.book, [without(SELECTION.book, 'data.book'), put(SELECTION.book, 'data.book', {}), put(SELECTION.book, 'data.book.0.shops', {}), put(SELECTION.book, 'data.book.0.shops.0.id', ''), without(SELECTION.book, 'data.HasMore'), without(SELECTION.book, 'total'), put(SELECTION.book, 'total', 'many'), put(SELECTION.book, 'data', null)]],
    };
    let n = 0;
    for (const [view, [key, , bodies]] of Object.entries(bad)) {
        for (const body of bodies) {
            n += 1;
            const fake = fakeTransport(selecting({ [key]: body }));
            const r = await run('data-selection', ['--view', view], fake, { now: NOW });
            assert.equal(r.code, 1, `${view} #${n}: ${r.err}`);
            assert.match(r.err, /\[SCHEMA_MISMATCH\]/, `${view} #${n}`);
            assert.equal(r.out, '', `${view} #${n}: nothing is printed as a result`);
        }
    }
    assert.ok(n >= 35);
    assert.match((await run('data-selection', ['--view', 'trend'], fakeTransport(selecting({ trend: bad.trend[2][0] })), { now: NOW })).err, /"lines" is missing, not a list/);
    assert.match((await run('data-selection', ['--view', 'square'], fakeTransport(selecting({ getSelectionSquareDataOverview: bad.square[2][1] })), { now: NOW })).err, /"chart" is an object, not a list/);
});

test('data-selection: a shop or own entry that lacks a column every captured shop carried is SCHEMA_MISMATCH; up_down stays optional; book_detail absent or null is own null, any other type is a mismatch', async () => {
    const bookWith = (change) => { const answer = clone(SELECTION.book); change(answer.data); return answer; };
    const ask = async (book, flags = []) => {
        const fake = fakeTransport(selecting({ book }));
        return { ...(await run('data-selection', ['--view', 'book', ...flags], fake, { now: NOW })), fake };
    };
    for (const key of ['name', 'category', 'rank', 'change', 'exp_index']) {
        const r = await ask(bookWith((d) => { delete d.book[0].shops[1][key]; }));
        assert.equal(r.code, 1, `${key}: ${r.err}`);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, key);
        assert.match(r.err, new RegExp(`row 1 of "shops" has no "${key}"`), key);
        assert.equal(r.out, '', key);
        assert.equal(r.fake.sent.length, 2, `${key}: the square, then the failing ranking page; no retry`);
        assert.deepEqual([r.fake.state.made, r.fake.state.closed], [1, 1], key);
    }
    assert.equal((await ask(bookWith((d) => { delete d.book[0].shops[0].rank; }), ['--raw'])).code, 1, '--raw is checked as well');
    // the caller's own entry has the same columns, and an id
    for (const key of ['id', 'name', 'category', 'rank', 'change', 'exp_index']) {
        const r = await ask(bookWith((d) => { delete d.book_detail[key]; }));
        assert.equal(r.code, 1, `own ${key}: ${r.err}`);
        assert.match(r.err, new RegExp(`data has no "book_detail.${key}"`), key);
        assert.equal(r.out, '', key);
    }
    for (const [label, value, message] of [
        ['a list', [], /data has "book_detail" as a list, not an object/], ['a text', 'x', /data has "book_detail" as a string, not an object/],
        ['a number', 7, /data has "book_detail" as a number, not an object/], ['true', true, /data has "book_detail" as a boolean, not an object/],
    ]) {
        for (const flags of [[], ['--raw']]) {
            const r = await ask(bookWith((d) => { d.book_detail = value; }), flags);
            assert.equal(r.code, 1, `${label} ${flags.join(' ')}: ${r.err}`);
            assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
            assert.match(r.err, message, label);
            assert.equal(r.out, '', label);
        }
    }
    // the platform sent no own entry (absent or null): own is null and nothing else changes
    for (const [label, change] of [['absent', (d) => { delete d.book_detail; }], ['null', (d) => { d.book_detail = null; }]]) {
        for (const flags of [[], ['--raw']]) {
            const r = await ask(bookWith(change), flags);
            assert.equal(r.code, 0, `${label} ${flags.join(' ')}: ${r.err}`);
            assert.equal(r.json().book.own, null, label);
            assert.equal(r.json().book.returned, 2, label);
        }
    }
    // up_down is optional on the own entry as on the shops, and a null value is a value
    const values = await ask(bookWith((d) => { delete d.book_detail.up_down; d.book[0].shops[0].rank = null; d.book[0].shops[0].exp_index = null; }));
    assert.equal(values.code, 0, values.err);
    assert.equal(values.json().book.own.upDown, null);
    assert.deepEqual([values.json().book.rows[0].rank, values.json().book.rows[0].expIndex], [null, null]);
});

test('data-selection: a change of 99999 next to a cnt of 0 is passed on unchanged as the integer it is (it looks like a "no comparison base" marker, which is unproven)', async () => {
    const square = envelope({ ...SQUARE.data, gmv_element: { cnt: 0, change: 99999 }, sale_content_cnt_element: { cnt: 0, change: 99999 } });
    const r = await run('data-selection', ['--view', 'square'], fakeTransport(selecting({ getSelectionSquareDataOverview: square })), { now: NOW });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().square.cards.gmv, { cnt: 0, change: 99999 });
    assert.deepEqual(r.json().square.cards.saleContent, { cnt: 0, change: 99999 });
    const raw = await run('data-selection', ['--view', 'square', '--raw'], fakeTransport(selecting({ getSelectionSquareDataOverview: square })), { now: NOW });
    assert.equal(raw.json().square.response.data.gmv_element.change, 99999);
    const help = (await run('data-selection', ['--help'])).out.replace(/\s+/g, ' '); // wrapped help: match across its line breaks
    assert.match(help, /A change of 99999 next to a cnt of 0 was seen on some square cards/);
    assert.match(help, /marker but is unproven/);
});

test('data-selection: the transport it opens is closed on success and on every kind of failure, also after some views were read; a usage error opens none', async () => {
    const shortShop = clone(SELECTION.book);
    delete shortShop.data.book[0].shops[0].rank;
    const cases = [
        ['success', ['--view', 'all'], selecting()],
        ['mismatch on the first view', ['--view', 'all'], selecting({ getSelectionSquareDataOverview: envelope(null) })],
        ['mismatch on the last view (book)', ['--view', 'all'], selecting({ book: shortShop })],
        ['no industry', ['--view', 'book'], selecting({ getSelectionSquareDataOverview: { ...SQUARE, data: { ...SQUARE.data, industry_id: 0 } } })],
        ['platform error', ['--view', 'all'], () => ({ st: 100, code: 100, msg: '暂无权限', data: null })],
        ['login answer', ['--view', 'overview'], () => ({ st: 10008, code: 10008, msg: '登录信息已失效，请重新登录~' })],
        ['empty body', ['--view', 'book'], () => ''],
    ];
    for (const [label, argv, handler] of cases) {
        const fake = fakeTransport(handler);
        const r = await run('data-selection', argv, fake, { now: NOW });
        assert.equal(r.code === 0, label === 'success', `${label}: ${r.err}`);
        assert.deepEqual([fake.state.made, fake.state.closed], [1, 1], label);
    }
    const usage = fakeTransport(() => { throw new Error('must not send'); });
    assert.equal((await run('data-selection', ['--view', 'everything'], usage, { now: NOW })).code, 2);
    assert.deepEqual([usage.state.made, usage.state.closed], [0, 0]);
});

test('data-selection: a platform business error keeps its code and words (exit 1); a login answer is exit 77; the first failure stops `all`', async () => {
    const fake = fakeTransport(() => ({ st: 100, code: 100, msg: '暂无权限', data: null }));
    const err = await run('data-selection', ['--view', 'all'], fake, { now: NOW });
    assert.equal(err.code, 1);
    assert.match(err.err, /\[PLATFORM_ERROR\].*code 100 — 暂无权限/);
    assert.equal(fake.sent.length, 1);
    const login = await run('data-selection', ['--view', 'overview'], fakeTransport(() => ({ st: 10008, code: 10008, msg: '登录信息已失效，请重新登录~' })), { now: NOW });
    assert.equal(login.code, 77);
    assert.match(login.err, /\[SESSION_EXPIRED\]/);
});

test('data-selection: usage errors happen before any request', async () => {
    const cases = [
        [['--view', 'everything'], /--view must be square, overview, trend, diagnose, flow, compare, book, all/],
        [['--view', 'trend', '--limit', '5'], /--limit and --max-pages apply to the book ranking only/],
        [['--max-pages', '2'], /--limit and --max-pages apply to the book ranking only/],
        [['--view', 'book', '--limit', '0'], /--limit must be a positive integer/],
        [['--view', 'book', '--max-pages', 'x'], /--max-pages must be a positive integer/],
        [['--view', 'book', '--page-size', '20'], /unknown option --page-size/],
        [['--time-range', '3'], /unknown option --time-range/],
        [['--transport', 'carrier-pigeon'], /--transport must be one of: page, http/],
    ];
    for (const [argv, message] of cases) {
        const fake = fakeTransport(() => { throw new Error('must not send'); });
        const r = await run('data-selection', argv, fake, { now: NOW });
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, message, argv.join(' '));
        assert.equal(fake.sent.length, 0, `${argv.join(' ')}: nothing was sent`);
        assert.equal(fake.state.made, 0, `${argv.join(' ')}: no transport was opened`);
    }
});

test('data-selection: --raw keeps the platform\'s answer per view, and the shops\' rows as sent for the ranking', async () => {
    const r = await run('data-selection', ['--view', 'all', '--raw'], fakeTransport(selecting()), { now: NOW });
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual(res.square, { response: SQUARE });
    assert.deepEqual(res.overview, { response: OVERVIEW });
    assert.deepEqual(res.trend, { response: TREND });
    assert.deepEqual(res.diagnose, { response: DIAGNOSE });
    assert.deepEqual(res.flow, { response: FLOW });
    assert.deepEqual(res.compare, { response: COMPARE });
    assert.deepEqual(res.book.rows, [shop(1), shop(2)]);
    assert.deepEqual(res.book.own, OWN);
});

test('data-selection: help states the window, the units and what was not verified', async () => {
    const r = await run('data-selection', ['--help']);
    assert.equal(r.code, 0);
    assert.match(r.out, /^dy buyin data-selection — .*\(read only\)/);
    assert.match(r.out, /--transport <t>/);
    assert.match(r.out, /unit of gmv and of every change is unverified/);
    assert.match(r.out, /Not verified:/);
    assert.match(r.out, /An empty result means/);
    assert.match(r.out.replace(/\s+/g, ' '), /is SCHEMA_MISMATCH, never a null/);
});

test('data-selection over HTTP: the same request through fetch; an empty 200 is SCHEMA_MISMATCH with exactly one request (book stops at the square)', async () => {
    const file = sessionAt(['buyin']);
    const fetch = fakeFetch(({ url }) => SELECTION[url.pathname.endsWith('/model') ? `model-${url.searchParams.get('data_module')}` : url.pathname.split('/').pop()]);
    const ok = await runHttp(['buyin', 'data-selection', '--view', 'compare', '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS, now: NOW } });
    assert.equal(ok.code, 0, ok.err);
    assert.equal(fetch.calls.length, 1);
    const url = new URL(fetch.calls[0].url);
    assert.equal(url.origin, 'https://buyin.jinritemai.com');
    assert.equal(url.pathname, '/pc/api/operation/model');
    assert.deepEqual(Object.fromEntries(url.searchParams), { time_list: '20260920,20260926', data_module: '2' });
    assert.equal(fetch.calls[0].method, 'GET');
    assert.equal(ok.json().transport.pageSignature, false);

    const emptyFetch = fakeFetch(() => new Response('', { status: 200 }));
    const bad = await runHttp(['buyin', 'data-selection', '--view', 'book', '--transport', 'http', '--session-file', file], { fetch: emptyFetch, extra: { commands: COMMANDS, now: NOW } });
    assert.equal(bad.code, 1);
    assert.match(bad.err, /\[SCHEMA_MISMATCH\].*not JSON \(HTTP 200, 0 bytes\)/);
    assert.match(bad.err, /empty 200 is how 百应 answers a request without the page signature/);
    assert.equal(bad.out, '');
    assert.equal(emptyFetch.calls.length, 1, 'no retry, and no ranking request after a failed square');
});

// ====================================================================================================================
// data-financial-orders: the order list (paged, from 1) and the filter dictionary
// ====================================================================================================================

const FIN = 'data-financial-orders';
const finId = (n) => String(3000000000000000000n + BigInt(n));

/** An order row with the 36 keys the answer carries (values made up; amounts in fen, cos_ratio in 1/10000). */
const finRow = (n, over = {}) => ({
    order_id: finId(n), product_id: String(1000000000000000000n + BigInt(n)), product_name: `测试商品${n}`, user_name: '测**买家', total_amount: 20000,
    cos_ratio: 1250, ideal_cos_fee: 2500, actual_cos_fee: 0, order_status: 'PAY_SUCC', pay_time: '2026/09/21 12:34:56', confirm_time: '-', settle_time: '-',
    is_haitao: false, stage_order: false, stage_one_pay_time: '', stage_two_pay_time: '', stage_one_pay_money: 0, commission_invoice: false,
    is_stepped_plan: false, threshold_order_count: null, stepped_ratio: null, estimated_stepped_cos_fee: 0, settle_stepped_cos_fee: 0,
    estimated_settle_time: '-', multi_settled: false, unsettled_event: '', buyer_app_id: '7001', frozen_rate: 0, unsettled_code: '',
    traffic_source: '直播', content_type: '商品卡', media_type_group_name: '直播', cos_ratio_type: 1, has_bonus_ratio: false, is_high_price_order: false,
    cos_ratio_type_name: '招商团长', ...over,
});
const finAnswer = (rows, total = rows.length) => ({ st: 0, code: 0, msg: 'success', extra: { now: 1790000000, log_id: 'log-made-up' }, data: rows, total });
const FILTERS = { st: 0, code: 0, msg: 'success', extra: { now: 1790000000, log_id: 'log-made-up' }, data: [{ filter_name: 'cos_ratio_type_filter', default_value: '-1', items: [{ value: '-1', label: '全部' }, { value: '1', label: '招商团长' }, { value: '0', label: '其他' }] }] };

/** An answering handler for `total` orders, pages from 1. */
const finPaged = (total, rowOf = (n) => finRow(n)) => (req) => {
    if (pathOf(req) === '/api/order/list/filterInfo') return FILTERS;
    const q = queryOf(req);
    const page = Number(q.page);
    const size = Number(q.pageSize);
    const from = (page - 1) * size;
    return finAnswer(Array.from({ length: Math.max(0, Math.min(size, total - from)) }, (_, i) => rowOf(from + i + 1)), total);
};

test('data-financial-orders: the page\'s request (GET, page 1 of 20, pay_success, all channels, the 7 days up to today in Beijing time)', async () => {
    const fake = fakeTransport(() => finAnswer([finRow(1)]));
    const r = await run(FIN, [], fake, { now: NOW });
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    const req = fake.sent[0];
    assert.equal(req.method, 'GET');
    assert.equal(req.body, null);
    assert.equal(pathOf(req), '/api/dataBoard/getShopOrderList');
    assert.deepEqual([...new URL(req.url).searchParams.keys()], ['page', 'pageSize', 'time_type', 'media_type_group', 'traffic_source', 'start_day', 'end_day', 'query_order_type']);
    assert.deepEqual(queryOf(req), {
        page: '1', pageSize: '20', time_type: 'pay_success', media_type_group: '-1', traffic_source: '0',
        start_day: '2026/09/21 00:00:00', end_day: '2026/09/28 23:59:59', query_order_type: '0',
    });
    const res = r.json();
    assert.deepEqual(res.window, { start: '2026-09-21', end: '2026-09-28' });
    assert.deepEqual(res.request, { time_type: 'pay_success', media_type_group: '-1', traffic_source: '0', query_order_type: '0' });
    assert.deepEqual(res.units, { amounts: 'fen (分)', cosRatio: '1/10000' });
    // The window moves with the Beijing date, not the UTC one: 2026-09-28T16:30Z is already 2026-09-29 there.
    const late = fakeTransport(() => finAnswer([]));
    await run(FIN, [], late, { now: () => Date.parse('2026-09-28T16:30:00Z') });
    assert.equal(queryOf(late.sent[0]).start_day, '2026/09/22 00:00:00');
    assert.equal(queryOf(late.sent[0]).end_day, '2026/09/29 23:59:59');
});

test('data-financial-orders: --start and --end set the window; --end alone starts 7 days before it; start after end is a usage error', async () => {
    const a = fakeTransport(() => finAnswer([]));
    assert.equal((await run(FIN, ['--start', '2026-09-01', '--end', '2026-09-05'], a, { now: NOW })).code, 0);
    assert.equal(queryOf(a.sent[0]).start_day, '2026/09/01 00:00:00');
    assert.equal(queryOf(a.sent[0]).end_day, '2026/09/05 23:59:59');
    const b = fakeTransport(() => finAnswer([]));
    assert.equal((await run(FIN, ['--end', '2026-03-02'], b, { now: NOW })).json().window.start, '2026-02-23');
    assert.equal(queryOf(b.sent[0]).start_day, '2026/02/23 00:00:00');
    const c = fakeTransport(() => finAnswer([]));
    assert.equal((await run(FIN, ['--start', '2026-09-28', '--end', '2026-09-28'], c, { now: NOW })).code, 0, 'one day is a window');
    assert.equal(financial.financialWindow({ start: '2026-09-01', end: '2026-09-09' }, '2026-09-28').start, '2026-09-01');
    assert.throws(() => financial.financialWindow({ start: '2026-09-10', end: '2026-09-09' }, '2026-09-28'), /--start is after --end/);
});

test('data-financial-orders: rows are projected in fen and 1/10000 as sent; buyer nickname and app are not there; "-" and "" are null', async () => {
    const rows = [
        finRow(1),
        finRow(2, {
            order_status: 'SETTLE', confirm_time: '2026/09/22 08:00:00', settle_time: '2026/09/25 09:00:00', estimated_settle_time: '2026/09/30', actual_cos_fee: 1500, ideal_cos_fee: 2500,
            content_type: '-', stage_one_pay_time: '2026/09/21 12:00:00', estimated_stepped_cos_fee: -1, unsettled_event: 'TEST_EVENT', unsettled_code: '42', cos_ratio_type: 9, cos_ratio_type_name: '阶梯佣金', is_stepped_plan: true, threshold_order_count: [1, 5], stepped_ratio: [100, 200],
        }),
        finRow(3, { order_status: 'REFUND' }),
        finRow(4, { order_status: 'CONFIRM' }),
        finRow(5, { order_status: 'SOMETHING_NEW' }),
    ];
    const r = await run(FIN, [], fakeTransport(() => finAnswer(rows)), { now: NOW });
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual(res.rows[0], {
        orderId: finId(1), productId: '1000000000000000001', productName: '测试商品1', orderStatus: 'PAY_SUCC', orderStatusName: '已付款',
        payTime: '2026-09-21 12:34:56', confirmTime: null, settleTime: null, estimatedSettleTime: null,
        totalAmount: 20000, cosRatio: 1250, idealCosFee: 2500, actualCosFee: 0,
        cosRatioType: 1, cosRatioTypeName: '招商团长',
        dynamicRatioType: null, originalCommissionRate: null, originalCommission: null, estimateDiscountedCommission: null,
        trafficSource: '直播', mediaTypeGroupName: '直播', contentType: '商品卡',
        isHaitao: false, stageOrder: false, stageOnePayTime: null, stageTwoPayTime: null, stageOnePayMoney: 0, commissionInvoice: false,
        isSteppedPlan: false, thresholdOrderCount: null, steppedRatio: null, estimatedSteppedCosFee: 0, settleSteppedCosFee: 0,
        multiSettled: false, unsettledEvent: null, unsettledCode: null, frozenRate: 0, hasBonusRatio: false, isHighPriceOrder: false,
    });
    const settled = res.rows[1];
    assert.equal(settled.orderStatusName, '已结算');
    assert.equal(settled.actualCosFee, 1500);
    assert.deepEqual([settled.confirmTime, settled.settleTime, settled.estimatedSettleTime], ['2026-09-22 08:00:00', '2026-09-25 09:00:00', '2026-09-30']);
    assert.equal(settled.contentType, null, '"-" is the platform\'s "none"');
    assert.equal(settled.stageOnePayTime, '2026-09-21 12:00:00');
    assert.equal(settled.estimatedSteppedCosFee, -1, 'the platform\'s "not computed yet" marker is passed on, never converted');
    assert.equal(settled.unsettledEvent, 'TEST_EVENT');
    assert.equal(settled.unsettledCode, '42');
    assert.deepEqual([settled.thresholdOrderCount, settled.steppedRatio], [[1, 5], [100, 200]]);
    assert.deepEqual(res.rows.map((x) => x.orderStatusName), ['已付款', '已结算', '退货退款', '已收货', null]);
    assert.equal(res.rows[4].orderStatus, 'SOMETHING_NEW', 'an unknown code keeps its text');
    assert.doesNotMatch(r.out, /买家|buyer_app_id|user_name|7001/, 'the buyer\'s nickname and app are not projected');
    // 36 platform keys, minus the two buyer fields, plus orderStatusName and the four discount columns (null: the captured rows have none).
    assert.equal(Object.keys(finRow(1)).length, 36);
    assert.equal(Object.keys(res.rows[0]).length, 39);
});

test('data-financial-orders: a legitimate empty answer is an empty, complete result', async () => {
    const r = await run(FIN, [], fakeTransport(() => finAnswer([], 0)), { now: NOW });
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual(res.rows, []);
    assert.equal(res.total, 0);
    assert.equal(res.complete, true);
});

test('data-financial-orders: an answer that is not the captured shape is SCHEMA_MISMATCH (exit 1), never an empty list', async () => {
    const good = finAnswer([finRow(1), finRow(2)]);
    const { data, ...noList } = good;
    const { total, ...noTotal } = good;
    const bad = {
        'list missing': noList, 'list is an object': { ...good, data: { list: good.data } }, 'list is null': { ...good, data: null }, 'list is text': { ...good, data: 'rows' },
        'row has no order_id': finAnswer([finRow(1), { ...finRow(2), order_id: undefined }]), 'row order_id is empty': finAnswer([{ ...finRow(1), order_id: '' }]),
        'row is not an object': finAnswer(['x']), 'total missing': noTotal, 'total null': { ...good, total: null }, 'total is text': { ...good, total: 'many' }, 'total negative': { ...good, total: -1 },
    };
    for (const [label, body] of Object.entries(bad)) {
        const fake = fakeTransport(() => body);
        const r = await run(FIN, [], fake, { now: NOW });
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.equal(r.out, '', label);
        assert.equal(fake.sent.length, 1, `${label}: one request, no retry`);
    }
    assert.match((await run(FIN, [], fakeTransport(() => noList), { now: NOW })).err, /"data" is missing, not a list/);
    assert.match((await run(FIN, [], fakeTransport(() => bad['row has no order_id']), { now: NOW })).err, /row 1 of "data" has no order_id/);
    assert.match((await run(FIN, [], fakeTransport(() => noTotal), { now: NOW })).err, /"total" is missing/);
});

test('data-financial-orders: a platform business error keeps its code and words (exit 1); a login answer is exit 77', async () => {
    const err = await run(FIN, [], fakeTransport(() => ({ st: 100, code: 100, msg: '时间跨度过大', data: null })), { now: NOW });
    assert.equal(err.code, 1);
    assert.match(err.err, /\[PLATFORM_ERROR\].*code 100 — 时间跨度过大/);
    const login = await run(FIN, [], fakeTransport(() => ({ st: 10008, code: 10008, msg: '登录信息已失效，请重新登录~' })), { now: NOW });
    assert.equal(login.code, 77);
    assert.match(login.err, /\[SESSION_EXPIRED\]/);
    assert.equal(login.out, '');
});

test('data-financial-orders: several pages from 1, the total decides the end; --limit, --max-pages, a short page and repeated rows behave as for the other lists', async () => {
    const fake = fakeTransport(finPaged(25));
    const r = await run(FIN, ['--page-size', '10'], fake, { now: NOW });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map((q) => queryOf(q).page), ['1', '2', '3']);
    assert.deepEqual(fake.sent.map((q) => queryOf(q).pageSize), ['10', '10', '10']);
    assert.equal(r.json().returned, 25);
    assert.equal(r.json().total, 25);
    assert.equal(r.json().complete, true);
    assert.equal(r.json().pages, 3);
    // every request carries the same window
    assert.equal(new Set(fake.sent.map((q) => queryOf(q).start_day + queryOf(q).end_day)).size, 1);

    const limited = fakeTransport(finPaged(100));
    const a = await run(FIN, ['--page-size', '10', '--limit', '15'], limited, { now: NOW });
    assert.equal(limited.sent.length, 2);
    assert.equal(a.json().returned, 15);
    assert.equal(a.json().complete, false);
    const capped = fakeTransport(finPaged(100));
    const b = await run(FIN, ['--page-size', '10', '--max-pages', '2'], capped, { now: NOW });
    assert.equal(capped.sent.length, 2);
    assert.equal(b.json().complete, false);

    // A short page does not end the read while the total says more; the result is then incomplete.
    const shortPage = fakeTransport((req) => finAnswer(queryOf(req).page === '1' ? [finRow(1), finRow(2)] : [], 30));
    const c = await run(FIN, ['--page-size', '10'], shortPage, { now: NOW });
    assert.equal(shortPage.sent.length, 2);
    assert.equal(c.json().returned, 2);
    assert.equal(c.json().complete, false);

    const same = fakeTransport(() => finAnswer([finRow(1), finRow(2)], 10));
    const d = await run(FIN, ['--page-size', '10'], same, { now: NOW });
    assert.equal(d.code, 1);
    assert.match(d.err, /\[SCHEMA_MISMATCH\].*page 2 opens with the same first row as page 1/);
    const shifted = fakeTransport((req) => finAnswer(queryOf(req).page === '1' ? [finRow(1), finRow(2)] : [finRow(3), finRow(2)], 4));
    const e = await run(FIN, ['--page-size', '10'], shifted, { now: NOW });
    assert.deepEqual(e.json().duplicateIds, [finId(2)]);
    assert.equal(e.json().complete, false);
});

test('data-financial-orders: the page\'s four page sizes are accepted, anything else is a usage error', async () => {
    for (const size of ['10', '20', '50', '100']) {
        const fake = fakeTransport(() => finAnswer([]));
        assert.equal((await run(FIN, ['--page-size', size], fake, { now: NOW })).code, 0, size);
        assert.equal(queryOf(fake.sent[0]).pageSize, size);
    }
    for (const size of ['30', '101', '0', 'x']) {
        const fake = fakeTransport(() => { throw new Error('must not send'); });
        const r = await run(FIN, ['--page-size', size], fake, { now: NOW });
        assert.equal(r.code, 2, size);
        assert.equal(fake.sent.length, 0);
    }
});

test('data-financial-orders: usage errors happen before any request', async () => {
    const cases = [
        [['--view', 'everything'], /--view must be orders, filters/],
        [['--start', '2026-09-10', '--end', '2026-09-09'], /--start is after --end/],
        [['--start', '2026-02-30'], /--start must be a date like 2026-09-28/],
        [['--end', '28/09/2026'], /--end must be a date like 2026-09-28/],
        [['--page-size', '30'], /--page-size must be 10, 20, 50, 100/],
        [['--limit', '0'], /--limit must be a positive integer/],
        [['--view', 'filters', '--limit', '5'], /--limit applies to the orders view only/],
        [['--view', 'filters', '--start', '2026-09-01'], /--start applies to the orders view only/],
        [['--time-type', 'settle'], /unknown option --time-type/],
        [['--transport', 'carrier-pigeon'], /--transport must be one of: page, http/],
    ];
    for (const [argv, message] of cases) {
        const fake = fakeTransport(() => { throw new Error('must not send'); });
        const r = await run(FIN, argv, fake, { now: NOW });
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, message, argv.join(' '));
        assert.equal(fake.sent.length, 0, `${argv.join(' ')}: nothing was sent`);
        assert.equal(fake.state.made, 0, `${argv.join(' ')}: no transport was opened`);
    }
});

test('data-financial-orders: --raw returns the platform\'s rows untouched (buyer fields included, as the platform sends them)', async () => {
    const rows = [finRow(1, { extra_platform_key: 1 }), finRow(2)];
    const r = await run(FIN, ['--raw'], fakeTransport(() => finAnswer(rows)), { now: NOW });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows, rows);
    assert.equal(r.json().rows[0].user_name, '测**买家');
});

test('data-financial-orders: the filters view reads the commission-type dictionary with one request and no query', async () => {
    const fake = fakeTransport(() => FILTERS);
    const r = await run(FIN, ['--view', 'filters'], fake, { now: NOW });
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    assert.equal(fake.sent[0].method, 'GET');
    assert.equal(pathOf(fake.sent[0]), '/api/order/list/filterInfo');
    assert.equal(new URL(fake.sent[0].url).search, '');
    assert.deepEqual(r.json().filters, [{ name: 'cos_ratio_type_filter', default: '-1', options: [{ value: '-1', label: '全部' }, { value: '1', label: '招商团长' }, { value: '0', label: '其他' }] }]);
    assert.equal(r.json().rows, undefined);
    const empty = await run(FIN, ['--view', 'filters'], fakeTransport(() => ({ ...FILTERS, data: [] })), { now: NOW });
    assert.deepEqual(empty.json().filters, []);
    const raw = await run(FIN, ['--view', 'filters', '--raw'], fakeTransport(() => FILTERS), { now: NOW });
    assert.deepEqual(raw.json().response, FILTERS);
    for (const body of [{ ...FILTERS, data: undefined }, { ...FILTERS, data: {} }, { ...FILTERS, data: [{ ...FILTERS.data[0], items: {} }] }, { ...FILTERS, data: [{ ...FILTERS.data[0], filter_name: undefined }] },
        { ...FILTERS, data: [{ ...FILTERS.data[0], items: [{ value: '1' }] }] }, { ...FILTERS, data: [{ ...FILTERS.data[0], items: [{ label: 'x' }] }] }]) {
        const bad = await run(FIN, ['--view', 'filters'], fakeTransport(() => body), { now: NOW });
        assert.equal(bad.code, 1, JSON.stringify(body).slice(0, 80));
        assert.match(bad.err, /\[SCHEMA_MISMATCH\]/);
        assert.equal(bad.out, '');
    }
});

/** The 33 columns all 20 captured order rows carried besides order_id and the two buyer fields (written out on purpose: the test states the contract). */
const ORDER_COLUMNS = ['product_id', 'product_name', 'order_status', 'pay_time', 'confirm_time', 'settle_time', 'estimated_settle_time', 'total_amount', 'cos_ratio',
    'ideal_cos_fee', 'actual_cos_fee', 'cos_ratio_type', 'cos_ratio_type_name', 'traffic_source', 'media_type_group_name', 'content_type', 'is_haitao', 'stage_order',
    'stage_one_pay_time', 'stage_two_pay_time', 'stage_one_pay_money', 'commission_invoice', 'is_stepped_plan', 'threshold_order_count', 'stepped_ratio',
    'estimated_stepped_cos_fee', 'settle_stepped_cos_fee', 'multi_settled', 'unsettled_event', 'unsettled_code', 'frozen_rate', 'has_bonus_ratio', 'is_high_price_order'];

test('data-financial-orders: an order that lacks a column every captured row carried is SCHEMA_MISMATCH, never a row of nulls; null, "" and 0 are values; --raw is checked too', async () => {
    const three = (change) => { const rows = [finRow(1), finRow(2), finRow(3)]; change(rows[1]); return finAnswer(rows); };
    assert.equal(ORDER_COLUMNS.length, 33);
    assert.deepEqual(ORDER_COLUMNS.filter((k) => !(k in finRow(1))), [], 'every listed column is one the fixture (36 captured keys) has');
    for (const key of ORDER_COLUMNS) {
        const fake = fakeTransport(() => three((row) => { delete row[key]; }));
        const r = await run(FIN, [], fake, { now: NOW });
        assert.equal(r.code, 1, `${key}: ${r.err}`);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, key);
        assert.match(r.err, new RegExp(`row 1 of "data" has no "${key}"`), key);
        assert.equal(r.out, '', `${key}: nothing is printed as a result`);
        assert.equal(fake.sent.length, 1, `${key}: one request, no retry`);
    }
    assert.equal((await run(FIN, ['--raw'], fakeTransport(() => three((row) => { delete row.total_amount; })), { now: NOW })).code, 1, '--raw is checked as well');
    // The platform renames every value column: one error naming them, not a row of nulls.
    const renamed = await run(FIN, [], fakeTransport(() => finAnswer([{ order_id: finId(1), amount_total: 100, ratio: 1000 }], 1)), { now: NOW });
    assert.equal(renamed.code, 1);
    assert.match(renamed.err, /\[SCHEMA_MISMATCH\].*row 0 of "data" has no "product_id", "product_name", "order_status"/);
    // The buyer fields are not read, so an order without them is fine; a key that is there with null, "", 0 or false is a value.
    const noBuyer = await run(FIN, [], fakeTransport(() => three((row) => { delete row.user_name; delete row.buyer_app_id; })), { now: NOW });
    assert.equal(noBuyer.code, 0, noBuyer.err);
    const nulls = Object.fromEntries(ORDER_COLUMNS.map((k) => [k, null]));
    const ok = await run(FIN, [], fakeTransport(() => three((row) => Object.assign(row, nulls, { product_name: '', total_amount: 0, is_haitao: false }))), { now: NOW });
    assert.equal(ok.code, 0, ok.err);
    const got = ok.json().rows[1];
    assert.deepEqual([got.productName, got.totalAmount, got.isHaitao, got.orderStatus, got.orderStatusName, got.cosRatio, got.payTime, got.contentType], ['', 0, false, null, null, null, null, null]);
});

test('data-financial-orders: a discounted order carries dynamicRatioType, originalCommissionRate, originalCommission and estimateDiscountedCommission (a real 0 stays 0); the others have null', async () => {
    // Made-up numbers. No captured order has these keys: names and meaning are from the page's code (see the command's header).
    const discounted = finRow(2, { dynamic_ratio_type: 1, original_commission_rate: 2500, original_commission: 5000, estimate_discounted_commission: 0 });
    const rows = [finRow(1), discounted, finRow(3, { dynamic_ratio_type: 0 })];
    const r = await run(FIN, [], fakeTransport(() => finAnswer(rows)), { now: NOW });
    assert.equal(r.code, 0, r.err);
    const pick = (x) => [x.dynamicRatioType, x.originalCommissionRate, x.originalCommission, x.estimateDiscountedCommission];
    assert.deepEqual(pick(r.json().rows[0]), [null, null, null, null], 'a row without the keys: null, not 0');
    assert.deepEqual(pick(r.json().rows[1]), [1, 2500, 5000, 0], 'as sent, a real 0 stays 0');
    assert.deepEqual(pick(r.json().rows[2]), [0, null, null, null]);
    assert.equal(r.json().rows[1].cosRatio, 1250, 'cosRatio and idealCosFee are as sent (after the discount when originalCommissionRate is there)');
    const raw = await run(FIN, ['--raw'], fakeTransport(() => finAnswer(rows)), { now: NOW });
    assert.deepEqual(raw.json().rows, rows);
    // The keys a row carries only sometimes are not required: rows without them pass (the captured ones), with null values too.
    const nulls = await run(FIN, [], fakeTransport(() => finAnswer([finRow(1, { dynamic_ratio_type: null, original_commission_rate: null, original_commission: null, estimate_discounted_commission: null })])), { now: NOW });
    assert.equal(nulls.code, 0, nulls.err);
    assert.deepEqual(pick(nulls.json().rows[0]), [null, null, null, null]);
});

test('data-financial-orders: a total smaller than the rows read is SCHEMA_MISMATCH (0 next to rows is what other 百应 endpoints answer); a total equal to them ends the read as complete', async () => {
    for (const [label, body] of [['total 0 next to 2 rows', finAnswer([finRow(1), finRow(2)], 0)], ['total 1 next to 2 rows', finAnswer([finRow(1), finRow(2)], 1)]]) {
        const fake = fakeTransport(() => body);
        const r = await run(FIN, [], fake, { now: NOW });
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.match(r.err, /\[SCHEMA_MISMATCH\].*"total" is \d but 2 rows have been read; it is not a row count in this answer/, label);
        assert.equal(r.out, '', label);
        assert.equal(fake.sent.length, 1, `${label}: one request, no retry, no claim that the read is complete`);
        assert.deepEqual([fake.state.made, fake.state.closed], [1, 1], label);
    }
    // Across pages: the total drops from 20 to 5 after 20 rows were read.
    const shrinking = fakeTransport((req) => {
        const page = Number(queryOf(req).page);
        return finAnswer(Array.from({ length: 10 }, (_, i) => finRow((page - 1) * 10 + i + 1)), page === 1 ? 20 : 5);
    });
    const s = await run(FIN, ['--page-size', '10'], shrinking, { now: NOW });
    assert.equal(s.code, 1);
    assert.match(s.err, /\[SCHEMA_MISMATCH\] 财务订单 page 2: "total" is 5 but 20 rows have been read/);
    assert.equal(s.out, '');
    assert.equal(shrinking.sent.length, 2);
    assert.deepEqual([shrinking.state.made, shrinking.state.closed], [1, 1]);
    // A total equal to the rows read ends the read, complete; a total above them is still "more" (the page cap then ends it incomplete).
    const exact = fakeTransport(finPaged(20));
    const e = await run(FIN, ['--page-size', '20'], exact, { now: NOW });
    assert.equal(e.code, 0, e.err);
    assert.equal(exact.sent.length, 1);
    assert.equal(e.json().complete, true);
    const more = await run(FIN, ['--page-size', '10', '--max-pages', '1'], fakeTransport(finPaged(100)), { now: NOW });
    assert.equal(more.code, 0, more.err);
    assert.equal(more.json().complete, false);
});

test('data-financial-orders: an order status that names a property of Object.prototype keeps no invented name and does not lose the key', async () => {
    const names = ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf'];
    const r = await run(FIN, [], fakeTransport(() => finAnswer(names.map((s, i) => finRow(i + 1, { order_status: s })))), { now: NOW });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows.map((x) => x.orderStatus), names);
    for (const x of r.json().rows) {
        assert.equal(Object.hasOwn(x, 'orderStatusName'), true, `${x.orderStatus}: the key is there`);
        assert.equal(x.orderStatusName, null, `${x.orderStatus}: and it is null`);
    }
});

test('data-financial-orders: the transport it opens is closed on success and on every kind of failure (also on a later page and in the filters view); a usage error opens none', async () => {
    const cases = [
        ['success', [], () => finAnswer([finRow(1)])],
        ['filters success', ['--view', 'filters'], () => FILTERS],
        ['order without a column', [], () => finAnswer([{ ...finRow(1), total_amount: undefined }])],
        ['total below the rows', [], () => finAnswer([finRow(1), finRow(2)], 1)],
        ['mismatch on page 2', ['--page-size', '10'], (req) => (queryOf(req).page === '1' ? finAnswer([finRow(1), finRow(2)], 4) : finAnswer([finRow(3), { ...finRow(4), cos_ratio: undefined }], 4))],
        ['filters schema mismatch', ['--view', 'filters'], () => ({ ...FILTERS, data: {} })],
        ['platform error', [], () => ({ st: 100, code: 100, msg: '时间跨度过大', data: null })],
        ['login answer', [], () => ({ st: 10008, code: 10008, msg: '登录信息已失效，请重新登录~' })],
        ['empty body', [], () => ''],
    ];
    for (const [label, argv, handler] of cases) {
        const fake = fakeTransport(handler);
        const r = await run(FIN, argv, fake, { now: NOW });
        assert.equal(r.code === 0, label.endsWith('success'), `${label}: ${r.err}`);
        assert.deepEqual([fake.state.made, fake.state.closed], [1, 1], label);
    }
    const usage = fakeTransport(() => { throw new Error('must not send'); });
    assert.equal((await run(FIN, ['--start', '2026-09-10', '--end', '2026-09-09'], usage, { now: NOW })).code, 2);
    assert.deepEqual([usage.state.made, usage.state.closed], [0, 0]);
});

test('data-financial-orders: help states units, buyer fields and what was not verified', async () => {
    const r = await run(FIN, ['--help']);
    assert.equal(r.code, 0);
    assert.match(r.out, /^dy buyin data-financial-orders — .*\(read only\)/);
    assert.match(r.out, /--transport <t>/);
    assert.match(r.out, /integers in 分/);
    assert.match(r.out, /Buyer nickname and buyer app are not in the projected rows/);
    assert.match(r.out, /Not verified:/);
    assert.match(r.out, /An empty result means/);
    assert.match(r.out.replace(/\s+/g, ' '), /a total below the rows read, and a row that lacks any of the columns every captured row carried, are SCHEMA_MISMATCH/);
    assert.match(r.out.replace(/\s+/g, ' '), /a non-null originalCommissionRate, cosRatio and idealCosFee are the values AFTER the creator's discount/, 'the help says what cosRatio means for a discounted order (line breaks aside)');
    assert.match(r.out.replace(/\s+/g, ' '), /No captured order has these four keys/);
});

test('data-financial-orders over HTTP: the same request through fetch; an empty 200 is SCHEMA_MISMATCH with exactly one request', async () => {
    const file = sessionAt(['buyin']);
    const fetch = fakeFetch(() => finAnswer([finRow(1)]));
    const ok = await runHttp(['buyin', FIN, '--transport', 'http', '--session-file', file, '--start', '2026-09-21', '--end', '2026-09-28'], { fetch, extra: { commands: COMMANDS, now: NOW } });
    assert.equal(ok.code, 0, ok.err);
    assert.equal(fetch.calls.length, 1);
    const call = fetch.calls[0];
    const url = new URL(call.url);
    assert.equal(call.method, 'GET');
    assert.equal(call.body, undefined);
    assert.equal(url.origin, 'https://buyin.jinritemai.com');
    assert.equal(url.pathname, '/api/dataBoard/getShopOrderList');
    assert.deepEqual(Object.fromEntries(url.searchParams), {
        page: '1', pageSize: '20', time_type: 'pay_success', media_type_group: '-1', traffic_source: '0', start_day: '2026/09/21 00:00:00', end_day: '2026/09/28 23:59:59', query_order_type: '0',
    });
    assert.match(call.headers.cookie, /sessionid=FAKE-SESSION-VALUE/);
    assert.equal(ok.json().transport.pageSignature, false);
    assert.doesNotMatch(ok.out, /买家|FAKE-SESSION-VALUE/);

    const emptyFetch = fakeFetch(() => new Response('', { status: 200 }));
    const bad = await runHttp(['buyin', FIN, '--transport', 'http', '--session-file', file], { fetch: emptyFetch, extra: { commands: COMMANDS, now: NOW } });
    assert.equal(bad.code, 1);
    assert.match(bad.err, /\[SCHEMA_MISMATCH\].*not JSON \(HTTP 200, 0 bytes\)/);
    assert.match(bad.err, /empty 200 is how 百应 answers a request without the page signature/);
    assert.equal(bad.out, '');
    assert.equal(emptyFetch.calls.length, 1, 'no retry, no second page');
    const filtersFetch = fakeFetch(() => new Response('', { status: 200 }));
    const f = await runHttp(['buyin', FIN, '--view', 'filters', '--transport', 'http', '--session-file', file], { fetch: filtersFetch, extra: { commands: COMMANDS, now: NOW } });
    assert.equal(f.code, 1);
    assert.equal(filtersFetch.calls.length, 1);
});

// ====================================================================================================================
// the pure helpers the data commands share
// ====================================================================================================================

test('data-common: dates and times in the platform\'s three notations, and nothing invented for anything else', () => {
    assert.equal(common.isoDay('2026/09/21'), '2026-09-21');
    assert.equal(common.isoDay('20260921'), '2026-09-21');
    assert.equal(common.isoDay('2026-09-21'), '2026-09-21');
    for (const bad of ['2026/02/30', '20261301', '2026-9-21', '09/21', '', '-', null, undefined, 20260921.5, 'x']) assert.equal(common.isoDay(bad), null, String(bad));
    assert.equal(common.isoTime('2026/09/21 12:34:56'), '2026-09-21 12:34:56');
    assert.equal(common.isoTime('2026/09/30'), '2026-09-30');
    for (const none of ['-', '', null, undefined]) assert.equal(common.isoTime(none), null, String(none));
    assert.equal(common.isoTime('yesterday'), 'yesterday', 'a notation it does not know is passed on as sent');
    assert.equal(common.shiftDay('2026-03-01', -1), '2026-02-28');
    assert.equal(common.shiftDay('2028-03-01', -1), '2028-02-29');
    assert.equal(common.shiftDay('2026-12-31', 1), '2027-01-01');
    assert.equal(common.compactDay('2026-09-21'), '20260921');
    assert.equal(common.slashDay('2026-09-21'), '2026/09/21');
    assert.equal(common.camel('sold_product_ratio'), 'soldProductRatio');
    assert.equal(common.camel('avg_cos_ratio'), 'avgCosRatio');
    assert.deepEqual([common.sent(undefined), common.sent(null), common.sent(0), common.sent(''), common.sent(false)], [null, null, 0, '', false]);
    assert.deepEqual([common.blankToNull(''), common.blankToNull(undefined), common.blankToNull(0), common.blankToNull('0'), common.blankToNull(null)], [null, null, 0, '0', null]);
    assert.equal(common.partOf([]), null);
    assert.equal(common.partOf('x'), null);
    assert.deepEqual(common.partOf({ a: 1 }), { a: 1 });
    assert.deepEqual(common.periodOf(['2026/09/21', '20260927']), { start: '2026-09-21', end: '2026-09-27', raw: ['2026/09/21', '20260927'] });
    assert.deepEqual(common.periodOf(['soon', '20260927']), { start: null, end: '2026-09-27', raw: ['soon', '20260927'] });
});

test('data-common: shapeProblem says what is wrong with a row (a missing key, a missing or retyped container or list, a bad list element) and lets null, "" and extra keys through', () => {
    const shape = { keys: ['a', 'b'], objects: { o: { keys: ['x'], lists: { l: null } } }, lists: { items: { keys: ['k'], lists: { r: null } } }, optional: { opt: { keys: ['z'] } } };
    const good = () => ({ a: null, b: '', extra: 1, o: { x: 0, l: [] }, items: [{ k: 1, r: [] }] });
    assert.equal(common.shapeProblem(good(), shape), null);
    assert.equal(common.shapeProblem({ ...good(), opt: null }, shape), null, 'an optional part may be null');
    assert.equal(common.shapeProblem({ ...good(), opt: { z: false } }, shape), null);
    assert.equal(common.shapeProblem({ ...good(), items: [] }, shape), null, 'an empty list is a list');
    const bad = [
        [(v) => { delete v.a; }, 'has no "a"'],
        [(v) => { delete v.a; delete v.b; }, 'has no "a", "b"'],
        [(v) => { delete v.o; }, 'has no "o" object'],
        [(v) => { v.o = null; }, 'has "o" as null, not an object'],
        [(v) => { v.o = 'x'; }, 'has "o" as a string, not an object'],
        [(v) => { v.o = []; }, 'has "o" as a list, not an object'],
        [(v) => { delete v.o.x; }, 'has no "o.x"'],
        [(v) => { delete v.o.l; }, 'has no "o.l" list'],
        [(v) => { v.o.l = {}; }, 'has "o.l" as an object, not a list'],
        [(v) => { delete v.items; }, 'has no "items" list'],
        [(v) => { v.items = {}; }, 'has "items" as an object, not a list'],
        [(v) => { v.items = [null]; }, 'has "items[0]" as null, not an object'],
        [(v) => { v.items = [{ k: 1, r: [] }, 3]; }, 'has "items[1]" as a number, not an object'],
        [(v) => { v.items = [{ r: [] }]; }, 'has no "items[0].k"'],
        [(v) => { v.items = [{ k: 1 }]; }, 'has no "items[0].r" list'],
        [(v) => { v.opt = 'x'; }, 'has "opt" as a string, not an object'],
        [(v) => { v.opt = {}; }, 'has no "opt.z"'],
    ];
    for (const [change, message] of bad) {
        const v = good();
        change(v);
        assert.equal(common.shapeProblem(v, shape), message);
    }
    assert.equal(common.shapeProblem({}, {}), null, 'a shape that asks for nothing finds nothing');
    assert.equal(common.shapeProblem({ a: 1 }, { keys: ['a'] }, 'row'), null);
    assert.equal(common.shapeProblem({}, { keys: ['a'] }, 'row'), 'has no "row.a"', 'the path names a nested object');
});

test('data-common: nameOf answers only the table\'s own codes; checkCounted accepts only a total that covers the rows read', () => {
    const names = { 1: '一', PAY: '付' };
    assert.deepEqual([common.nameOf(names, 1), common.nameOf(names, '1'), common.nameOf(names, 'PAY')], ['一', '一', '付']);
    for (const code of [2, 'constructor', 'toString', '__proto__', 'hasOwnProperty', undefined, null, {}, [1], true]) assert.equal(common.nameOf(names, code), null, String(code));
    common.checkCounted(3, 3, 'x');
    common.checkCounted(0, 0, 'x');
    common.checkCounted(3, 10, 'x');
    for (const [seen, total] of [[4, 3], [1, 0]]) {
        assert.throws(() => common.checkCounted(seen, total, 'x'), (e) => e.code === 'SCHEMA_MISMATCH' && e.exitCode === 1 && /"total" is \d but \d rows have been read/.test(e.message));
    }
});

test('data-common: --view is one of the allowed names or a usage error', () => {
    assert.equal(common.viewOption({}, ['a', 'b'], 'b'), 'b');
    assert.equal(common.viewOption({ view: 'a' }, ['a', 'b'], 'b'), 'a');
    assert.throws(() => common.viewOption({ view: 'c' }, ['a', 'b'], 'b'), /--view must be a, b \(got "c"\)/);
});
