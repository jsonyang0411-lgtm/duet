import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as productOnline from '../src/commands/fxg/product-shelf-online.mjs';
import * as productOffline from '../src/commands/fxg/product-offline.mjs';
import * as productStatus from '../src/commands/fxg/product-status.mjs';
import { canOnlineRequest, launchLimit, onlineFields, onlineRequest } from '../src/commands/fxg/product-shelf-online.mjs';
import { HOST_MODAL_UNKNOWN, launchText, newOperationId } from '../src/commands/fxg/product-shelf-common.mjs';
import { RESTORE_NOTE } from '../src/commands/fxg/product-offline.mjs';
import { SITES } from '../src/sites.mjs';
import {
    OTHER_SHOP, SHOP, answered, formPairs, identityAnswer, makePlatform, runCli,
} from './fxg-shelf-helpers.mjs';
import { IDS, STOCK, agree, defineShelfMatrix, okRows, stockAnswer } from './fxg-shelf-matrix.mjs';

// fxg product-online (registration-ready; the request is grade B, never seen on the wire, and lacks the page's own client token): the whole matrix of
// test/write-reference.test.mjs (test/fxg-shelf-matrix.mjs), then what is specific to a launch — the literal requests (the launch and the platform's own
// launch check), the states, the check's answers, and the way back. The answers of the fake platform use only the shapes the page's code reads: a list of
// { product_id, code, msg } for the launch, `data.limit_reason` for the check. Every id, name and number is made up.

const { A, B, C, D, GONE } = IDS;
const COMMANDS = { fxg: { 'product-online': productOnline, 'product-offline': productOffline, 'product-status': productStatus } };
const CANONLINE = 'POST /product/tproduct/canOnline';
const WRITE = 'POST /product/tproduct/batchLaunchProduct';
const NOW = 1790000000000;

// the launch check: `state.check` decides what it answers
function canOnline(state, { url, body }) {
    state.checks ??= [];
    state.checks.push(JSON.parse(body));
    switch (state.check ?? 'clear') {
        case 'clear': return answered(url.href, { code: 0, msg: 'success', data: {} });
        case 'no-data': return answered(url.href, { code: 0, msg: 'success' });
        case 'null-data': return answered(url.href, { code: 0, msg: 'success', data: null });
        case 'null-limit': return answered(url.href, { code: 0, msg: 'success', data: { limit_reason: null } });
        case 'limit': return answered(url.href, { code: 0, msg: 'success', data: { limit_reason: { limit_title: '商品被限制上架', limit_text: `请先完善 <b>资质</b> ${state.shop ?? SHOP}`, button_text: '去处理', can_continue: false, url_path: '/ffa/x', new_page: true } } });
        case 'limit-continue': return answered(url.href, { code: 0, msg: 'success', data: { limit_reason: { limit_title: '提示', limit_text: '需要确认', can_continue: true } } });
        case 'limit-no-words': return answered(url.href, { code: 0, msg: 'success', data: { limit_reason: {} } });
        case 'limit-not-object': return answered(url.href, { code: 0, msg: 'success', data: { limit_reason: 'x' } });
        case 'data-not-object': return answered(url.href, { code: 0, msg: 'success', data: 'x' });
        case 'data-list': return answered(url.href, { code: 0, msg: 'success', data: [] });
        case 'refuse': return answered(url.href, { code: 60001, msg: `校验失败 ${state.shop ?? SHOP}` });
        case 'wall': return answered(url.href, {}, { status: 429 });
        case 'login': return answered(url.href, { code: 10008, msg: '登录信息已失效，请重新登录~' });
        case 'empty': return answered(url.href, null, { text: '' });
        default: return answered(url.href, { code: 999, msg: `unknown check mode ${state.check}` });
    }
}

defineShelfMatrix({
    name: 'product-online',
    mod: productOnline,
    commands: COMMANDS,
    writePath: '/product/tproduct/batchLaunchProduct',
    products: () => new Map([
        [A, { status: 1, check_status: 7, name: '测试商品甲' }],
        [B, { status: 1, check_status: 7, name: '测试商品乙' }],
        [C, { status: 0, check_status: 3, name: '测试商品丙' }],
        [D, { status: 1, check_status: 4, name: '测试商品丁' }],
    ]),
    apply: (state, id) => { const p = state.products.get(id); p.status = 0; p.check_status = 3; },
    isApplied: (state, id) => state.products.get(id).status === 0,
    okAnswer: okRows,
    listRequired: true,
    hasNoop: true,
    noopText: 'on-sale',
    hasBlocked: true,
    blockedDetail: /blocked \(\(status 1 下线, check_status 4 商品审核驳回\): only a product that reads offline with check_status 7 \(可直接上架\) is launched here/,
    staleFrom: null,
    goodFrom: 'offline',
    drift: (state, id) => { const p = state.products.get(id); p.status = 0; p.check_status = 3; },
    driftDetail: /state changed after approval \(approved offline, now on-sale\)/,
    before: 'offline',
    after: 'on-sale',
    restore: (id) => ({ targetId: id, to: 'offline', from: 'on-sale' }),
    reads: { before: [STOCK], beforeWrite: [CANONLINE], after: [STOCK] },
    agreementTo: 'on-sale',
    agreementFrom: 'offline',
    handleRead: (state, req) => (req.url.pathname === '/product/tproduct/canOnline' ? canOnline(state, req) : undefined),
    badArgv: [
        ['--product-id', A, '--from', 'on-sale'],
        ['--agreement', agree([{ id: A, to: 'offline' }])],
        ['--agreement', agree([{ id: A, to: 'on-sale', from: 'on-sale' }])],
    ],
});

const fresh = (write = 'ok', extra = {}) => ({
    products: new Map([
        [A, { status: 1, check_status: 7, name: '测试商品甲' }], [B, { status: 1, check_status: 7, name: '测试商品乙' }],
        [C, { status: 0, check_status: 3, name: '测试商品丙' }], [D, { status: 1, check_status: 4, name: '测试商品丁' }],
    ]),
    write, writes: [], checks: [], ...extra,
});

/** The platform of this file: identity, the stock list, the launch check, the launch (with the failure mode `state.write`) — and, for the round trip, the offline write. */
function platform(state) {
    return makePlatform(({ url, body, headers }) => {
        if (url.pathname === '/shopuser/cb/price/shopInfo') return identityAnswer(url, state.shop ?? SHOP);
        if (url.pathname === '/stock/manage/list') return stockAnswer(url, body, state.products);
        if (url.pathname === '/product/tproduct/canOnline') return canOnline(state, { url, body });
        if (url.pathname === '/product/tproduct/batchLaunchProduct' || url.pathname === '/product/tproduct/batchOffline') {
            const pairs = formPairs(body);
            const ids = pairs.filter(([k]) => k === 'product_ids[]').map(([, v]) => v);
            state.writes.push({ path: url.pathname, query: [...url.searchParams], pairs, body, ids, contentType: headers.find(([k]) => k.toLowerCase() === 'content-type')?.[1], fields: Object.fromEntries(pairs.filter(([k]) => k !== 'product_ids[]')) });
            const offline = url.pathname.endsWith('batchOffline');
            for (const id of ids) {
                const p = state.products.get(id);
                if (!p) continue;
                if (offline) { p.status = 1; p.check_status = state.afterOffline ?? 7; } else { p.status = 0; p.check_status = 3; }
            }
            return answered(url.href, { code: 0, msg: 'success', data: okRows(ids) });
        }
        return answered(url.href, { code: 999, msg: `unexpected ${url.pathname}` });
    });
}
const go = async (argv, state, { env, name = 'product-online' } = {}) => {
    const p = platform(state);
    const r = await runCli(['fxg', name, ...argv], p, COMMANDS, { env, now: () => NOW });
    assert.equal(p.closed, p.made, 'every transport that was made was closed');
    return { r, p, state };
};
const item = (r, id = A) => r.json().items.find((it) => it.targetId === id);
const paths = (p) => p.requests.map((x) => `${x.method} ${new URL(x.url).pathname}`);
const OPERATION_ID = /^batch_online_1790000000000_[0-9a-f]{12}-[0-9a-f]{6}-[0-9a-f]{12}$/;

test('request fidelity: the launch is, literally, the request the page code builds — form body, encoding, content type, query, and NOT the page\'s request_extra or its failure marker', async () => {
    const { r, p, state } = await go(['--product-id', `${A},${B}`, '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.equal(state.writes.length, 1);
    const sent = p.requests.find((x) => x.method === 'POST' && new URL(x.url).pathname === '/product/tproduct/batchLaunchProduct');
    const url = new URL(sent.url);
    assert.equal(`${url.origin}${url.pathname}${url.search}`, 'https://fxg.jinritemai.com/product/tproduct/batchLaunchProduct?appid=1&_bid=ffa_goods');
    const operationId = state.writes[0].fields.operation_id;
    assert.match(operationId, OPERATION_ID);
    assert.equal(sent.body, `product_ids%5B%5D=${A}&product_ids%5B%5D=${B}&channel_type=10&operation_id=${operationId}&appid=1&_bid=ffa_goods`);
    assert.deepEqual(sent.headers, [['Content-Type', 'application/x-www-form-urlencoded']]);
    for (const added of ['__token', '_lid', 'a_bogus', 'verifyFp', 'fp', 'request_extra', 'request_extra[_aToken]', '_signError', 'sync_sub_product']) {
        assert.equal(url.searchParams.has(added), false, added);
        assert.equal(state.writes[0].pairs.some(([k]) => k === added), false, added);
    }
    assert.match(r.json().evidence.notSent, /request_extra/);
    assert.match(r.json().preCheck, /a run first asks the platform's own launch check \(POST \/product\/tproduct\/canOnline, JSON, the same operation id\)/);
    assert.match(r.json().evidence.unknown, /whether the platform accepts a launch without it/);
    // the same request from the exported builders
    const built = onlineRequest(SITES.fxg, [A, B], operationId);
    assert.equal(built.body, sent.body);
    assert.equal(built.url, sent.url);
    assert.deepEqual(onlineFields([A], 'x'), { product_ids: [A], channel_type: '10', operation_id: 'x', appid: 1, _bid: 'ffa_goods' });
    assert.equal(onlineRequest(SITES.fxg, [A], 'op').body, `product_ids%5B%5D=${A}&channel_type=10&operation_id=op&appid=1&_bid=ffa_goods`, 'one product is still an array');
});

test('the platform\'s own launch check is the page\'s JSON POST: same ids, same operation id as the launch, the page\'s two common keys, asked once for the whole batch just before the write', async () => {
    const { r, p, state } = await go(['--product-id', `${A},${B}`, '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.equal(state.checks.length, 1);
    const check = p.requests.find((x) => new URL(x.url).pathname === '/product/tproduct/canOnline');
    const url = new URL(check.url);
    assert.equal(check.method, 'POST');
    assert.equal(`${url.origin}${url.pathname}${url.search}`, 'https://fxg.jinritemai.com/product/tproduct/canOnline?appid=1&_bid=ffa_goods');
    assert.deepEqual(check.headers, [['Content-Type', 'application/json;charset=UTF-8']]);
    const body = JSON.parse(check.body);
    assert.deepEqual(Object.keys(body), ['product_ids', 'channel_type', 'operation_id', 'appid', '_bid']);
    assert.deepEqual([body.product_ids, body.channel_type, body.appid, body._bid], [[A, B], '10', 1, 'ffa_goods']);
    assert.equal(body.operation_id, state.writes[0].fields.operation_id, 'the check and the launch share the operation id');
    // order: the reads, the check, the write, the read-back
    assert.deepEqual(paths(p), [STOCK, STOCK, CANONLINE, WRITE, STOCK, STOCK]);
    // the exported builder is that request
    const built = canOnlineRequest(SITES.fxg, [A, B], body.operation_id);
    assert.equal(built.body, check.body);
    assert.equal(built.url, check.url);
    assert.equal(built.method, 'POST');
});

test('a preview sends no POST that is not a read: no launch check, no launch; a run with nothing to send does not ask the check either', async () => {
    const preview = await go(['--product-id', `${A},${B}`], fresh());
    assert.equal(preview.r.code, 0);
    assert.deepEqual(paths(preview.p), [STOCK, STOCK]);
    assert.deepEqual(preview.state.checks, []);
    assert.deepEqual(preview.state.writes, []);
    const nothing = await go(['--product-id', `${C},${D},${GONE}`, '--execute'], fresh());
    assert.equal(nothing.r.code, 1);
    assert.deepEqual(nothing.state.checks, [], 'no product could be sent, so nothing was asked');
    assert.deepEqual(nothing.state.writes, []);
    assert.equal(item(nothing.r, C).outcome, 'NO_CHANGE_NEEDED');
});

test('the operation id is the page\'s H5("batch_online")_<ms>_<12 hex>-<6 hex>-<12 hex>, taken from the injected clock, and the same in the preview and the run', async () => {
    assert.match(newOperationId('batch_online', NOW), OPERATION_ID);
    const preview = await go(['--product-id', A], fresh());
    assert.match(preview.r.json().request.body.operation_id, /^batch_online_<digits>_[0-9a-f<>digits]+-[0-9a-f<>digits]+-[0-9a-f<>digits]+$/);
    assert.deepEqual(preview.r.json().request.body.product_ids, [A]);
});

test('the states: only status 1 with check_status 7 (可直接上架) is launched; on sale is NO_CHANGE_NEEDED; every other state is blocked with the platform\'s numbers and the page\'s names — never sent', async () => {
    const cases = [
        [{ status: 1, check_status: 7 }, 'offline'],
        [{ status: 0, check_status: 3 }, 'on-sale'],
        [{ status: 1, check_status: 3 }, '(status 1 下线, check_status 3 审核通过)'],
        [{ status: 1, check_status: 2 }, '(status 1 下线, check_status 2 商品审核中)'],
        [{ status: 1, check_status: 5 }, '(status 1 下线, check_status 5 封禁)'],
        [{ status: 0, check_status: 2 }, '(status 0 在线, check_status 2 商品审核中)'],
        [{ status: 2, check_status: 7 }, '(status 2 删除, check_status 7 可直接上架)'],
        [{ status: -2, check_status: 3 }, '(status -2 彻底删除, check_status 3 审核通过)'],
        [{ status: 9, check_status: 99 }, '(status 9, check_status 99)'],
        [{ status: 1, check_status: 'x' }, '(status 1 下线, check_status x)'],
    ];
    for (const [row, text] of cases) assert.equal(launchText(row), text, JSON.stringify(row));
    // through the command: a state the stock list carries is judged the same way
    const state = fresh();
    state.products.set(B, { status: 1, check_status: 3, name: '测试商品乙' });
    const { r } = await go(['--product-id', `${A},${B}`, '--execute'], state);
    assert.equal(item(r, A).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, B).outcome, 'FAILED');
    assert.equal(item(r, B).notSent, true);
    assert.equal(item(r, B).currentValue, '(status 1 下线, check_status 3 审核通过)');
    assert.match(item(r, B).detail, /the page's row button launches any other offline product too and its dialog calls that 提交审核/);
    // the row button launches such a product with its own request too (only its dialog's words differ), so it is not "another flow": this command simply does not send it
    assert.match(item(r, B).detail, /\(the platform then sends the product to review\); this command does not send it/);
    assert.doesNotMatch(item(r, B).detail, /another flow/);
    assert.deepEqual(state.writes[0].ids, [A]);
});

test('the read-back shows what the platform did: a launch that put the product into review reads as a state that is neither the previous nor the requested — ACCEPTED_UNVERIFIED, never a success', async () => {
    const state = fresh();
    const p = makePlatform(({ url, body }) => {
        if (url.pathname === '/stock/manage/list') return stockAnswer(url, body, state.products);
        if (url.pathname === '/product/tproduct/canOnline') return canOnline(state, { url, body });
        state.writes.push(body);
        state.products.get(A).check_status = 2; // the platform took it into review; status stays 1
        return answered(url.href, { code: 0, msg: 'success', data: okRows([A]) });
    });
    const r = await runCli(['fxg', 'product-online', '--product-id', A, '--execute'], p, COMMANDS);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /a later read shows \(status 1 下线, check_status 2 商品审核中\), which is neither the previous value \(offline\) nor the requested on-sale/);
    assert.equal(item(r).observedValue, '(status 1 下线, check_status 2 商品审核中)');
    assert.equal(p.closed, p.made);
});

test('launchLimit reads a check answer the way the page does: no data or no limit_reason is no limit; a limit_reason is the platform\'s words; a shape nobody knows is SCHEMA_MISMATCH', () => {
    for (const none of [{}, { data: null }, { data: {} }, { data: { limit_reason: null } }, { data: { other: 1 } }, undefined, null]) assert.equal(launchLimit(none), null, JSON.stringify(none));
    assert.equal(launchLimit({ data: { limit_reason: { limit_title: '标题', limit_text: '<a href="x">正文</a> 说明' } } }), '标题 — 正文 说明');
    assert.equal(launchLimit({ data: { limit_reason: { limit_text: '只有正文' } } }), '只有正文');
    assert.equal(launchLimit({ data: { limit_reason: {} } }), 'the platform reports a launch limit and gives no words');
    assert.match(launchLimit({ data: { limit_reason: { limit_title: 't', can_continue: true } } }), /\(the page would let its operator click through; this tool cannot\)/);
    assert.doesNotMatch(launchLimit({ data: { limit_reason: { limit_title: 't', can_continue: 'yes' } } }), /click through/);
    assert.equal(launchLimit({ data: { limit_reason: { limit_title: 5, limit_text: null } } }), 'the platform reports a launch limit and gives no words', 'a title that is not text says nothing');
    assert.equal(launchLimit({ data: { limit_reason: { limit_text: 'x'.repeat(500) } } }).length, 300);
    for (const bad of [{ data: 'x' }, { data: [] }, { data: 7 }, { data: true }, { data: { limit_reason: 'x' } }, { data: { limit_reason: [] } }, { data: { limit_reason: 0 } }]) {
        assert.throws(() => launchLimit(bad), /SCHEMA_MISMATCH/, JSON.stringify(bad));
    }
});

test('the launch check refuses: every product STATE_CONFLICT in the platform\'s own words (the account id it repeats masked), no launch, no token step, exit 1', async () => {
    const { r, p, state } = await go(['--product-id', `${A},${B}`, '--execute'], fresh('ok', { check: 'limit' }));
    assert.equal(r.code, 1);
    for (const id of [A, B]) {
        assert.equal(item(r, id).outcome, 'STATE_CONFLICT');
        assert.match(item(r, id).detail, /^the platform's own launch check \(canOnline\) refuses: 商品被限制上架 — 请先完善 资质 <digits>$/);
    }
    assert.equal(r.json().overall, 'REFUSED');
    assert.deepEqual(state.writes, []);
    assert.equal(paths(p).includes(WRITE), false);
    assert.equal(r.json().platformWrites, 0);
    assert.deepEqual(r.json().restore, []);
    assert.doesNotMatch(r.out + r.err, new RegExp(SHOP));
    const cont = await go(['--product-id', A, '--execute'], fresh('ok', { check: 'limit-continue' }));
    assert.equal(item(cont.r).outcome, 'STATE_CONFLICT');
    assert.match(item(cont.r).detail, /提示 — 需要确认 \(the page would let its operator click through; this tool cannot\)/);
    assert.deepEqual(cont.state.writes, []);
    const words = await go(['--product-id', A, '--execute'], fresh('ok', { check: 'limit-no-words' }));
    assert.match(item(words.r).detail, /gives no words/);
});

test('no limit in the check answer — no data, null data, null limit_reason, an empty object — goes on to the launch', async () => {
    for (const check of ['clear', 'no-data', 'null-data', 'null-limit']) {
        const { r, state } = await go(['--product-id', A, '--execute'], fresh('ok', { check }));
        assert.equal(r.code, 0, `${check}: ${r.err}`);
        assert.equal(item(r).outcome, 'VERIFIED_SUCCESS', check);
        assert.equal(state.writes.length, 1, check);
    }
});

test('a check answer of a shape nobody knows, a business refusal, an empty body: fail closed — STATE_CONFLICT, nothing written, the reason says the check could not complete', async () => {
    for (const check of ['limit-not-object', 'data-not-object', 'data-list', 'refuse', 'empty']) {
        const { r, state, p } = await go(['--product-id', A, '--execute'], fresh('ok', { check }));
        assert.equal(r.code, 1, check);
        assert.equal(item(r).outcome, 'STATE_CONFLICT', check);
        assert.match(item(r).detail, /the pre-send check could not complete/, check);
        assert.deepEqual(state.writes, [], check);
        assert.equal(paths(p).includes(WRITE), false, check);
        assert.equal(state.checks.length, 1, `${check}: asked once, never retried`);
    }
    const refused = await go(['--product-id', A, '--execute'], fresh('ok', { check: 'refuse' }));
    assert.match(item(refused.r).detail, /校验失败 <digits>/);
});

test('a wall or a login answer met by the launch check stops the run: nothing was written, exit 76 / 77, and the run says the write was not sent', async () => {
    const wall = await go(['--product-id', A, '--execute'], fresh('ok', { check: 'wall' }));
    assert.equal(wall.r.code, 76);
    assert.equal(wall.r.json().stop.kind, 'wall');
    assert.equal(wall.r.json().stop.requestSent, false);
    assert.deepEqual(wall.state.writes, []);
    assert.equal(wall.r.json().platformWrites, 0);
    const login = await go(['--product-id', A, '--execute'], fresh('ok', { check: 'login' }));
    assert.equal(login.r.code, 77);
    assert.equal(login.r.json().stop.kind, 'login');
    assert.deepEqual(login.state.writes, []);
});

test('the platform refuses the launch for lack of the page\'s token (a business refusal in words): FAILED with the words, the read-back confirms nothing moved, exit 1 — the caveat of this command in one run', async () => {
    const state = fresh();
    const p = makePlatform(({ url, body }) => {
        if (url.pathname === '/stock/manage/list') return stockAnswer(url, body, state.products);
        if (url.pathname === '/product/tproduct/canOnline') return canOnline(state, { url, body });
        state.writes.push(body);
        return answered(url.href, { code: 2001, msg: '请求校验未通过，请刷新页面重试' });
    });
    const r = await runCli(['fxg', 'product-online', '--product-id', A, '--execute'], p, COMMANDS);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /the platform refused this write and said why: code 2001 — 请求校验未通过，请刷新页面重试/);
    assert.match(item(r).detail, /A later read confirms the value did not change/);
    assert.equal(state.writes.length, 1, 'never retried');
    assert.equal(state.products.get(A).status, 1);
});

test('the way back: the run\'s restore, written as an agreement, is accepted by product-offline and takes the product off the shelf again — from the state the launch wrote', async () => {
    const state = fresh();
    const first = await go(['--product-id', A, '--from', 'offline', '--execute'], state);
    assert.equal(first.r.code, 0, first.r.err);
    assert.equal(state.products.get(A).status, 0);
    const back = agree(first.r.json().restore.map((x) => ({ id: x.targetId, to: x.to, from: x.from })));
    const undone = await go(['--agreement', back, '--execute'], state, { name: 'product-offline' });
    assert.equal(undone.r.code, 0, undone.r.err);
    assert.equal(state.products.get(A).status, 1, 'off the shelf again');
    assert.equal(item(undone.r).outcome, 'VERIFIED_SUCCESS');
    // and product-offline's own restore is an agreement for product-online: a full circle
    const again = agree(undone.r.json().restore.map((x) => ({ id: x.targetId, to: x.to, from: x.from })));
    const round = await go(['--agreement', again, '--execute'], state);
    assert.equal(round.r.code, 0, round.r.err);
    assert.equal(state.products.get(A).status, 0);
    assert.equal(state.writes.map((w) => w.path.split('/').at(-1)).join(), 'batchLaunchProduct,batchOffline,batchLaunchProduct');
    // the agreement guards the way back like any other: if the product moved meanwhile, it is not overwritten
    state.products.get(A).status = 1;
    state.products.get(A).check_status = 7;
    const stale = await go(['--agreement', agree([{ id: A, to: 'offline', from: 'on-sale' }]), '--execute'], state, { name: 'product-offline' });
    assert.equal(item(stale.r).outcome, 'NO_CHANGE_NEEDED', 'already offline: nothing to write');
});

test('the way back of product-offline is CONDITIONAL: product-online launches only a product that reads check_status 7, and what an offline leaves is not known — with 7 the round trip works, with check_status 3 the restore is blocked (FAILED, nothing sent), and the offline result says so beforehand', async () => {
    for (const [after, works] of [[7, true], [3, false]]) {
        const state = fresh('ok', { afterOffline: after });
        state.products.set(A, { status: 0, check_status: 3, name: '测试商品甲' }); // A is on sale
        const off = await go(['--product-id', A, '--execute'], state, { name: 'product-offline' });
        const label = `the platform leaves check_status ${after}`;
        assert.equal(off.r.code, 0, `${label}: ${off.r.err}`);
        assert.equal(item(off.r).outcome, 'VERIFIED_SUCCESS', label);
        assert.deepEqual(state.products.get(A), { status: 1, check_status: after, name: '测试商品甲' }, label);
        const res = off.r.json();
        assert.deepEqual(res.restore, [{ targetId: A, to: 'on-sale', from: 'offline' }], `${label}: the restore is offered in both worlds`);
        assert.equal(res.restoreNote, RESTORE_NOTE, `${label}: the result says what the restore needs, next to the restore`);
        assert.match(res.restoreNote, /launches only a product that reads offline with check_status 7/);
        assert.match(res.restoreNote, /what check_status an offline leaves is NOT known/);
        assert.match(res.restoreNote, /holds only if each product reads check_status 7 now/);
        assert.match(res.restoreNote, /a product that then reads any other check_status is blocked by product-online \(FAILED, nothing sent/);
        const back = await go(['--agreement', agree(res.restore.map((x) => ({ id: x.targetId, to: x.to, from: x.from }))), '--execute'], state);
        if (works) {
            assert.equal(back.r.code, 0, `${label}: ${back.r.err}`);
            assert.equal(item(back.r).outcome, 'VERIFIED_SUCCESS', label);
            assert.deepEqual(state.products.get(A), { status: 0, check_status: 3, name: '测试商品甲' }, label);
            assert.deepEqual(state.writes.map((w) => w.path.split('/').at(-1)), ['batchOffline', 'batchLaunchProduct'], label);
        } else {
            assert.equal(back.r.code, 1, label);
            assert.equal(item(back.r).outcome, 'FAILED', label);
            assert.equal(item(back.r).notSent, true, label);
            assert.equal(item(back.r).blocked, true, label);
            assert.match(item(back.r).detail, /^blocked \(\(status 1 下线, check_status 3 审核通过\): only a product that reads offline with check_status 7 \(可直接上架\) is launched here; /, label);
            assert.match(item(back.r).detail, /nothing was sent for it$/, label);
            assert.equal(back.r.json().platformWrites, 0, label);
            assert.deepEqual(back.r.json().restore, [], label);
            assert.deepEqual(back.state.checks, [], `${label}: nothing could be sent, so the launch check was not asked either`);
            assert.deepEqual(state.writes.map((w) => w.path.split('/').at(-1)), ['batchOffline'], `${label}: the restore sent nothing`);
            assert.deepEqual(state.products.get(A), { status: 1, check_status: 3, name: '测试商品甲' }, `${label}: still offline`);
        }
    }
});

test('the restore note is there exactly when the result offers a restore: a preview, a product that is already offline and a refused write have none; a run that wrote has it next to `restore`', async () => {
    const onSale = () => { const state = fresh(); state.products.set(A, { status: 0, check_status: 3, name: '测试商品甲' }); return state; };
    const preview = await go(['--product-id', A], onSale(), { name: 'product-offline' });
    assert.equal(preview.r.json().restoreNote, undefined, 'a preview offers no restore');
    const already = await go(['--product-id', B, '--execute'], fresh(), { name: 'product-offline' });
    assert.equal(item(already.r, B).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(already.r.json().restoreNote, undefined, 'nothing was written, so there is no restore to explain');
    const refusing = makePlatform(({ url, body }) => {
        if (url.pathname === '/shopuser/cb/price/shopInfo') return identityAnswer(url);
        if (url.pathname === '/stock/manage/list') return stockAnswer(url, body, onSale().products);
        return answered(url.href, { code: 40001, msg: '下架失败' }); // batchOffline refused
    });
    const refused = await runCli(['fxg', 'product-offline', '--product-id', A, '--execute'], refusing, COMMANDS);
    assert.equal(item(refused, A).outcome, 'FAILED');
    assert.deepEqual(refused.json().restore, []);
    assert.equal(refused.json().restoreNote, undefined, 'a refused write changed nothing: no restore, no note');
    const wrote = await go(['--product-id', A, '--execute'], onSale(), { name: 'product-offline' });
    assert.equal(wrote.r.json().restore.length, 1);
    assert.equal(wrote.r.json().restoreNote, RESTORE_NOTE);
    assert.match(RESTORE_NOTE, /read it \(fxg product-status\) before relying on the restore/);
    // product-online's own restore (an agreement for product-offline) has no such condition: offline takes what reads on-sale, and a launch reads back on-sale
    assert.equal((await go(['--product-id', A, '--execute'], fresh())).r.json().restoreNote, undefined);
});

test('the launch check is a POST that goes out on every real run and is a request, not a write, in this tool\'s accounting: platformWrites counts the launch only, the ledger calls the check a request — and the help and the result say so, and that it has never been seen and may have side effects', async () => {
    const good = await go(['--product-id', A, '--execute'], fresh());
    assert.equal(good.r.code, 0, good.r.err);
    const posts = good.p.requests.filter((x) => x.method === 'POST').map((x) => new URL(x.url).pathname).filter((x) => x !== '/stock/manage/list'); // the stock list is a POST read
    assert.deepEqual(posts, ['/product/tproduct/canOnline', '/product/tproduct/batchLaunchProduct'], 'two POSTs that are not the stock list went out');
    assert.equal(good.r.json().platformWrites, 1, 'one of them is a write in the accounting');
    assert.deepEqual(good.p.ledger.map((l) => l.purpose).filter((x) => x !== 'request'), ['write'], 'the check is a "request" in the ledger, the launch the only "write"');
    const refused = await go(['--product-id', A, '--execute'], fresh('ok', { check: 'limit' }));
    assert.equal(refused.state.checks.length, 1, 'the check POST went out');
    assert.equal(refused.r.json().platformWrites, 0, 'and a run that only refused reports no write');
    for (const text of [good.r.json().preCheck, productOnline.help.replace(/\s+/g, ' ')]) {
        assert.match(text, /is a request and not a write in this tool's accounting \(platformRequests, not platformWrites\)|counted as a request, not as a write \(platformRequests, not platformWrites\)/);
        assert.match(text, /never been seen on the wire/);
        assert.match(text, /whether it has side effects is (not|NOT) known/);
    }
    assert.match(good.r.json().preCheck, /goes out on every real run/);
    assert.match(productOnline.help.replace(/\s+/g, ' '), /goes out on every real run before the launch/);
});

test('a launch check that cannot be read or completed ends the batch as STATE_CONFLICT — and the help and the result name that case, not only a refusal in the platform\'s words', async () => {
    const help = productOnline.help.replace(/\s+/g, ' ');
    assert.match(help, /STATE_CONFLICT = the approved state no longer holds, or the launch check refused or could not be completed \(its answer could not be read: nothing was sent\)/);
    assert.match(help, /and so does an answer it could not read or a check that could not be completed \(nothing is sent\)/);
    const { r } = await go(['--product-id', A, '--execute'], fresh('ok', { check: 'data-not-object' }));
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /^the pre-send check could not complete: \[SCHEMA_MISMATCH\]/);
    assert.match(r.json().preCheck, /on an answer it cannot read and when the check cannot be completed \(STATE_CONFLICT, nothing sent\)/);
    assert.match(productOnline.help, /launch check refused or could not be completed/, 'the word the caller reads in the outcome list is the word of the result');
});

test('what is not known about the list\'s own confirm dialog is said: the batch hook hands the confirmation to a host-supplied renderShelveOrOffModal when there is one, and its onClickOk can add fields — in the result of product-online and of product-offline, and in their helps', async () => {
    assert.match(HOST_MODAL_UNKNOWN, /renderShelveOrOffModal/);
    assert.match(HOST_MODAL_UNKNOWN, /onClickOk can add fields to this request/);
    assert.match(HOST_MODAL_UNKNOWN, /the provider is not in the script store/);
    const online = await go(['--product-id', A, '--execute'], fresh());
    assert.match(online.r.json().evidence.unknown, /whether the platform accepts a launch without it; whether the list's host supplies its own confirm dialog \(renderShelveOrOffModal/);
    const onSale = fresh();
    onSale.products.set(A, { status: 0, check_status: 3, name: '测试商品甲' });
    const offline = await go(['--product-id', A, '--execute'], onSale, { name: 'product-offline' });
    assert.equal(offline.r.json().evidence.unknown, HOST_MODAL_UNKNOWN);
    for (const help of [productOnline.help, productOffline.help]) assert.match(help.replace(/\s+/g, ' '), /whether the list's host supplies its own confirm dialog \(renderShelveOrOffModal\) that adds fields to the request/);
});

test('an identity that does not match stops the launch check too: exit 79 and neither the reads, nor the check, nor the launch is sent', async () => {
    const { r, p, state } = await go(['--product-id', A, '--execute', '--expect-shop-id', SHOP], fresh('ok', { shop: OTHER_SHOP }));
    assert.equal(r.code, 79);
    assert.deepEqual(paths(p), ['GET /shopuser/cb/price/shopInfo']);
    assert.deepEqual(state.checks, []);
});

test('help: says what it is, the platform function, the launch check, the client token and that acceptance is unknown, the restore, the availability, and the outcome words', () => {
    const first = productOnline.help.split('\n')[0];
    assert.match(first, /^dy fxg product-online — .* \(WRITE: a preview unless --execute\)$/);
    const text = productOnline.help.replace(/\s+/g, ' ');
    for (const word of [
        'POST /product/tproduct/batchLaunchProduct', 'POST /product/tproduct/canOnline', 'limit_reason', 'check_status 7', 'THE CLIENT TOKEN', 'request_extra', 'does not compute or imitate it',
        'NOT known', 'agreement for `fxg product-offline`', 'Availability: registered and previewable', 'page transport is the way this write was designed for', 'VERIFIED_SUCCESS', 'STATE_CONFLICT',
        '--execute', '--agreement', 'the page\'s row button launches such a product too and its dialog calls that 提交审核; this command does not send it',
    ]) assert.ok(text.includes(word), word);
    assert.doesNotMatch(text, /another flow/);
});
