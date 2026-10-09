import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as boost from '../src/commands/qianchuan/boost-plans.mjs';
import { BIDS, uniBody } from '../src/commands/qianchuan/uni-campaigns.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';
import { AAVID, GFVERSION, lostConnection, pageFactory, raw, runCommand } from './qianchuan-write-helpers.mjs';
import { watch } from './qianchuan-watch-helpers.mjs';

// `qianchuan boost-plans` (QC-16, read only): the boost fields of the 全域推广 · 推商品 plan rows — the same list-required / list-optional requests as `uni-campaigns`, with only the
// boost fields kept. Where the fields sit was seen on the list-required row and the list-optional entry of ONE 推商品 放量 plan (capture of 2026-09-28); no 推直播间 row and no row with a running task was ever captured. Every id and value here
// is made up, each field with its own value.

const NAME = 'boost-plans';
const REQUIRED = '/ad/api/pmc/v1/uni-promotion/ad/list-required';
const OPTIONAL = '/ad/api/pmc/v1/uni-promotion/ad/list-optional';

async function go(argv, handler, { expectMade = 1 } = {}) {
    const factory = pageFactory(handler);
    const w = watch(factory);
    const r = await runCommand(argv, w.wrap(boost), NAME, factory);
    assert.equal(w.unclosed(), 0, `the command closed every transport it made (${argv.join(' ')})`);
    assert.equal(factory.closed, factory.made, `every transport that was made was closed (${argv.join(' ')})`);
    assert.equal(factory.made, expectMade, `transports made (${argv.join(' ')})`);
    return { ...r, factory };
}
const dead = () => { throw new Error('must not send'); };
const ad = (id, over = {}) => ({
    id, name: `测试计划${id}`, marGoal: 1, smartBidType: 7, budget: '1230000', budgetMode: 0, ecpRoi2Goal: 2, externalActionName: 'x', adOptType: 0, adDeliveryType: 0, adDeliveryName: '投放中',
    frozenReasonType: 0, operation: { optStatusOperation: { editable: true, code: 0, msg: '' } }, createTime: '1790000000', modifyTime: '1790000001', ...over,
});
const planAnswer = (ads, { total = String(ads.length), sessionId = 'sess-1' } = {}) => ({ status_code: 0, message: 'success', data: { adInfos: ads, adStatsMap: {}, adGoodsMap: {}, moduleErrors: {}, sessionId, pagination: { page: 1, pageSize: 20, totalNum: total } } });
const interfere = (over = {}) => ({ enableRaise: true, interfereToolStatusForShow: 3, interfereToolStatusForStrategy: 4, ...over });
const assist = (over = {}) => ({ create: { visible: true, editable: false, reason: '暂不可用' }, assistTaskAggShowStatusMap: { 1: { status: 9 } }, ...over });
/** list-required answers one plan (and no boost field of its own), list-optional answers its boost fields. */
const platform = ({ required = [ad('101')], optional = { 101: { interfereToolInfo: interfere(), assistTaskAggInfo: assist() } }, total } = {}) => (req) => {
    const path = new URL(req.url.href ?? req.url).pathname;
    if (path === REQUIRED) return planAnswer(required, { total });
    if (path === OPTIONAL) return planAnswer(Object.entries(optional).map(([id, extra]) => ad(id, extra)));
    return { status_code: 999, message: `unexpected ${path}` };
};
const ONE = ['--view', 'product', '--bid', 'nobid'];

test('the fixture tells its fields apart (the codes and the states of a boost row each have their own value)', () => {
    const i = interfere();
    assert.equal(new Set([i.interfereToolStatusForShow, i.interfereToolStatusForStrategy]).size, 2);
    const a = assist();
    assert.notEqual(a.create.reason, a.create.visible);
});

test('the requests are the page\'s and uni-campaigns\': the flat list-required body of the view, then the session-keyed list-optional with the modules of the bid — one listing per view and bid', async () => {
    const r = await go(['--start', '2026-09-01', '--end', '2026-09-02', '--page-size', '5'], platform());
    assert.equal(r.code, 0, r.err);
    const required = r.factory.sent.filter((s) => s.path === REQUIRED);
    assert.equal(required.length, 4, 'two views by two bids');
    assert.deepEqual(JSON.parse(required[0].body), uniBody({ aavid: AAVID, view: 'product', bid: 'custom', start: '2026-09-01', end: '2026-09-02', page: 1, pageSize: 5 }));
    assert.equal(required[0].query.aavid, AAVID);
    assert.equal(required[0].query.gfversion, GFVERSION);
    const optional = r.factory.sent.filter((s) => s.path === OPTIONAL);
    assert.deepEqual(JSON.parse(optional[0].body), { _origin_ajax_: 1, SessionID: 'sess-1', ListAdsModules: BIDS.custom.optionalModules, aavid: AAVID });
    assert.deepEqual(JSON.parse(optional[1].body).ListAdsModules, BIDS.nobid.optionalModules);
    assert.deepEqual(r.json().listings.map((l) => `${l.view}/${l.bid}`), ['商品自选/控成本投放', '商品自选/放量投放', '全店托管/控成本投放', '全店托管/放量投放']);
    assert.equal(r.json().optional, 'merged');
    assert.match(r.json().fieldsSeenOn, /one 推商品 放量 plan \(2026-09-28 capture\); no 推直播间 row/);
    assert.doesNotMatch(r.out + r.err, new RegExp(AAVID));
});

test('the boost fields of a plan: the list-optional entry\'s interfereToolInfo and assistTaskAggInfo, every field as the platform sent it and none renamed into a name it never had', async () => {
    const r = await go(ONE, platform());
    assert.equal(r.code, 0, r.err);
    const row = r.json().listings[0].rows[0];
    assert.deepEqual(row, {
        id: '101', name: '测试计划101', smartBidType: 7, switch: 'on',
        interfere: { enableRaise: true, statusForShow: 3, statusForShowName: 'Raising', statusForStrategy: 4, statusForStrategyName: null },
        assist: { canCreate: { visible: true, editable: false, reason: '暂不可用' }, showStatusMap: { 1: { status: 9 } } },
        optionalEntry: 'merged',
    });
    assert.equal(r.json().listings[0].total, 1);
    assert.equal(r.json().complete, true);
});

test('a plan without the fields reads null (not a guess); the list-optional entry wins over the list-required row; a plan with no entry says so; a row that carries the info itself is used', async () => {
    const own = ad('201', { assistTaskAggInfo: assist({ create: { visible: false, editable: false, reason: '' } }) });
    const r = await go(ONE, platform({ required: [ad('101'), own, ad('301', { interfereToolInfo: interfere({ enableRaise: false }) })], optional: { 101: {}, 201: { assistTaskAggInfo: assist({ create: { visible: true, editable: true, reason: '' } }) } } }));
    assert.equal(r.code, 0, r.err);
    const [bare, winner, none] = r.json().listings[0].rows;
    assert.deepEqual([bare.interfere, bare.assist, bare.optionalEntry], [null, null, 'merged']);
    assert.deepEqual(winner.assist.canCreate, { visible: true, editable: true, reason: null }, 'the entry\'s own info wins, an empty reason is null');
    assert.deepEqual([none.optionalEntry, none.interfere.enableRaise], ['missing', false], 'no list-optional entry for the plan, and the list-required row\'s own info is still shown');
    // the same for the interfere info: the entry's own wins over the row's, field by field taken from the ONE that is used
    const both = await go(ONE, platform({ required: [ad('401', { interfereToolInfo: interfere({ enableRaise: false, interfereToolStatusForShow: 7, interfereToolStatusForStrategy: 8 }) })], optional: { 401: { interfereToolInfo: interfere({ enableRaise: true, interfereToolStatusForShow: 5, interfereToolStatusForStrategy: 6 }) } } }));
    assert.deepEqual(both.json().listings[0].rows[0].interfere, { enableRaise: true, statusForShow: 5, statusForShowName: null, statusForStrategy: 6, statusForStrategyName: null });
    // a row that carries the info itself with no list-optional entry at all
    const solo = await go(ONE, platform({ required: [own], optional: {} }));
    assert.equal(solo.json().listings[0].rows[0].assist.canCreate.visible, false);
});

test('a boost field of another type than the captured one is SCHEMA_MISMATCH (nothing on stdout) — never read as "no boost"', async () => {
    const cases = {
        'interfereToolInfo a list': { interfereToolInfo: [] }, 'enableRaise text': { interfereToolInfo: interfere({ enableRaise: 'yes' }) },
        'status for show text': { interfereToolInfo: interfere({ interfereToolStatusForShow: '3' }) }, 'status for strategy a float': { interfereToolInfo: interfere({ interfereToolStatusForStrategy: 1.5 }) },
        'assistTaskAggInfo text': { assistTaskAggInfo: 'x' }, 'create a list': { assistTaskAggInfo: { create: [] } }, 'visible text': { assistTaskAggInfo: assist({ create: { visible: 'true' } }) },
        'editable a number': { assistTaskAggInfo: assist({ create: { editable: 1 } }) }, 'reason a number': { assistTaskAggInfo: assist({ create: { reason: 5 } }) },
        'the map a list': { assistTaskAggInfo: assist({ assistTaskAggShowStatusMap: [] }) }, 'the map text': { assistTaskAggInfo: assist({ assistTaskAggShowStatusMap: 'x' }) },
    };
    for (const [name, entry] of Object.entries(cases)) {
        const r = await go(ONE, platform({ optional: { 101: entry } }));
        assert.equal(r.code, 1, name);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, name);
        assert.equal(r.out, '', name);
    }
});

test('--raw returns the whole rows (with the list-optional entry under optional); a failed list-optional leaves the boost fields unknown and says why; --view and --bid narrow the listings', async () => {
    const raw1 = await go([...ONE, '--raw'], platform());
    const row = raw1.json().listings[0].rows[0];
    assert.equal(row.id, '101');
    assert.deepEqual(row.optional.interfereToolInfo, interfere());
    assert.equal(row.budget, '1230000', 'the platform\'s own row, untouched');
    const failing = await go(ONE, (req) => (new URL(req.url.href ?? req.url).pathname === OPTIONAL ? { status_code: 3001, message: '会话缓存信息已失效', data: {} } : planAnswer([ad('101')])));
    assert.equal(failing.code, 0, failing.err);
    assert.match(failing.json().listings[0].notes[0].optionalError, /3001/);
    assert.deepEqual(failing.json().listings[0].rows[0].optionalEntry, 'missing');
    const narrow = await go(['--view', 'shop'], platform());
    assert.deepEqual(narrow.json().listings.map((l) => l.view), ['全店托管', '全店托管']);
    assert.equal(narrow.factory.sent.filter((s) => s.path === REQUIRED).length, 2);
});

test('a platform error passes through with its words; login words are 77; a wall is 76; a lost connection is one failed request', async () => {
    const business = await go(ONE, () => ({ status_code: 2001, message: '参数错误' }));
    assert.equal(business.code, 1);
    assert.match(business.err, /\[PLATFORM_ERROR\].*status_code 2001 — 参数错误/);
    assert.equal((await go(ONE, () => ({ status_code: 40101, message: '登录信息已失效，请重新登录' }))).code, 77);
    assert.equal((await go(ONE, () => raw({ sent: true, status: 429, text: '{}', headerNames: [] }))).code, 76);
    const lost = await go(ONE, () => { throw lostConnection(); });
    assert.equal(lost.code, 1);
    assert.equal(lost.factory.sent.length, 1);
});

test('usage errors come before a transport exists — the account option first — and nothing is sent', async () => {
    for (const [argv, words] of [
        [['--aavid', 'abc'], '--aavid must be digits'], [['--aavid', 'abc', '--view', 'nope'], '--aavid must be digits'],
        [['--view', 'nope'], '--view must be product, shop or all'], [['--view', 'constructor'], '--view must be product, shop or all'], [['--view', '__proto__'], '--view must be product, shop or all'],
        [['--bid', 'nope'], '--bid must be custom, nobid or all'], [['--bid', 'toString'], '--bid must be custom, nobid or all'],
        [['--start', '2026-09-03', '--end', '2026-09-02'], '--start is after --end'], [['--start', 'yesterday'], '--start must be a date like'],
        [['--limit', '0'], 'positive integer'], [['--page-size', '101'], '--page-size must be at most 100'], [['--bogus'], 'unknown option'],
    ]) {
        const r = await go(argv, dead, { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.ok(r.err.includes(words), `${argv.join(' ')}: ${r.err}`);
        assert.deepEqual(r.factory.sent, []);
    }
});

test('over HTTP list-optional is not asked (it needs the page signature): the fields then come from list-required only, and the result says why', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: AAVID, gfversion: GFVERSION } });
    const extra = { commands: { qianchuan: { [NAME]: boost } } };
    const fetch = fakeFetch(({ url }) => (url.pathname === REQUIRED ? planAnswer([ad('101', { interfereToolInfo: interfere() })]) : { status_code: 999, message: 'unexpected' }));
    const r = await runHttp(['qianchuan', NAME, ...ONE, '--transport', 'http', '--session-file', file], { fetch, extra });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fetch.calls.map((c) => new URL(c.url).pathname), ['/getSecsdkCsrfToken', REQUIRED], 'the token step of a POST, then one list-required — and no list-optional');
    assert.equal(r.json().optional, 'not asked over HTTP: list-optional needs the page signature');
    assert.equal(r.json().listings[0].rows[0].optionalEntry, 'not asked');
    assert.equal(r.json().listings[0].rows[0].interfere.statusForShow, 3);
    const empty = await runHttp(['qianchuan', NAME, ...ONE, '--transport', 'http', '--session-file', file], { fetch: fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } })), extra });
    assert.equal(empty.code, 1);
    assert.match(empty.err, /\[SCHEMA_MISMATCH\].*the answer is not JSON \(HTTP 200, 0 bytes\)/);
});

test('the status codes of interfereToolInfo carry the names the plan table\'s own cell gives them (uni-pmc index~158 module 656068: D1 for the show status, aV for the strategy); any other code keeps its code and has no name', async () => {
    const { INTERFERE_TOOL_STATUS_FOR_SHOW, INTERFERE_TOOL_STATUS_FOR_STRATEGY, interfereInfo } = await import('../src/commands/qianchuan/boost-plans.mjs');
    assert.deepEqual(INTERFERE_TOOL_STATUS_FOR_SHOW, { 1: 'Can', 2: 'CanNot', 3: 'Raising', 4: 'FinishRaise', 9: 'Slowing', 10: 'FinishSlow' });
    assert.deepEqual(INTERFERE_TOOL_STATUS_FOR_STRATEGY, { 1: 'Can', 2: 'CanNot' });
    const row = (show, strategy) => interfereInfo({ enableRaise: false, interfereToolStatusForShow: show, interfereToolStatusForStrategy: strategy }, 'x');
    for (const [code, name] of Object.entries(INTERFERE_TOOL_STATUS_FOR_SHOW)) assert.equal(row(Number(code), 1).statusForShowName, name, `show ${code}`);
    for (const [code, name] of Object.entries(INTERFERE_TOOL_STATUS_FOR_STRATEGY)) assert.equal(row(1, Number(code)).statusForStrategyName, name, `strategy ${code}`);
    for (const code of [0, 5, 6, 7, 8, 11, 12, -1, 100]) assert.deepEqual([row(code, code).statusForShowName, row(code, code).statusForStrategyName], [null, null], `code ${code} has no name`);
    assert.deepEqual([row(undefined, undefined).statusForShow, row(undefined, undefined).statusForShowName], [null, null], 'a status the row does not carry is null, with no name');
    // the strategy table is not the show table: 3 is a show status (Raising) and no strategy status
    assert.equal(row(3, 3).statusForShowName, 'Raising');
    assert.equal(row(3, 3).statusForStrategyName, null);
});
