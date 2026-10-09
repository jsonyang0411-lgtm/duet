import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as crmAuthors from '../src/commands/buyin/crm-authors.mjs';
import * as sampleStatusCounts from '../src/commands/buyin/sample-status-counts.mjs';
import * as sampleOrders from '../src/commands/buyin/sample-orders.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';

// 百应 part B, 达人库 and 样品: crm-authors, sample-status-counts, sample-orders. All values below are made up; the shapes are the ones the 2026-09-28 page
// captures showed. The modules run through io.commands (the real dispatch) whether or not they are registered yet.

const COMMANDS = { buyin: { 'crm-authors': crmAuthors, 'sample-status-counts': sampleStatusCounts, 'sample-orders': sampleOrders } };

/**
 * A page transport that answers from a handler and records what was asked, how many transports the command made (`made`: a
 * usage error must come before makeTransport, which opens a background tab in the real page transport) and how many of them it
 * closed (`closed`: a command that forgets close() leaks the CDP connection, or the HTTP ledger, on every run).
 */
function fakeTransport(handler) {
    const sent = [];
    const fake = { sent, made: 0, closed: 0 };
    fake.make = () => {
        fake.made += 1;
        let closed = false;
        return {
            kind: 'page',
            async request(req) {
                sent.push(req);
                const out = handler(req, sent.length);
                const text = typeof out === 'string' ? out : JSON.stringify(out);
                return { sent: true, status: 200, text, responseURL: req.url, signing: {} };
            },
            async evaluate() { return {}; },
            close() {
                if (!closed) {
                    closed = true;
                    fake.closed += 1;
                }
            },
        };
    };
    return fake;
}

async function run(argv, fake, extra = {}) {
    const out = [];
    const err = [];
    const code = await main(argv, {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: fake?.make, commands: COMMANDS, ...extra,
    });
    // Whatever the run ended in (a result, a changed answer, a platform error, a login answer), every transport it made was closed.
    if (fake) assert.equal(fake.closed, fake.made, `every transport a command makes is closed (${argv.join(' ')})`);
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}

/** A usage error is raised before anything is sent, and before a transport is even made. */
const assertNothingStarted = (fake, label) => {
    assert.equal(fake.sent.length, 0, `${label}: nothing was sent`);
    assert.equal(fake.made, 0, `${label}: no transport was made (usage errors come before makeTransport)`);
};

const flat = (text) => text.replace(/\s+/g, ' '); // help text is wrapped; compare it as running text
const q = (req) => Object.fromEntries(new URL(req.url).searchParams);
const p = (req) => new URL(req.url).pathname;

// ---- crm-authors -----------------------------------------------------------------------------------------------

const pairId = (n) => `2000000000000000${String(n).padStart(3, '0')}`;
const crmRow = (n, extra = {}) => ({
    author: {
        name: `测试达人${n}`, aweme_id: `test${n}`, category_list: ['测试类目'], avator: 'https://example.invalid/avatar.png', author_level: 3,
        contact: { phone: 'TEST-PHONE-VALUE', wechat: 'TEST-WECHAT-VALUE' }, uid: `TESTTOKEN-${n}`, de_uid: `2000000${String(n).padStart(4, '0')}`,
        tag: { has_contact: n === 2 }, city: '测试城市', fans_num: 5000 + n,
    },
    follower: { id: '1', name: '测试跟进人' }, coop_status_info: { coop_status: 7, sub_coop_status: 5, no_order_30d: false }, remark: { str: '测试备注' },
    send_sample_cnt: 2, pay_product_cnt: 5, estimate_cos_fee: 12345, estimate_settled_gmv: 100000, settled_order_cnt: 3, disabled_select: false,
    pair_id: pairId(n), source: 3, bind_cart_product_cnt: 8,
    author_connection: { rule_link: 'https://example.invalid/rule', im_status: 1, im_hover_text: '测试提示' }, data_visible_status: 1, pay_gmv: 250000, pay_order_cnt: 4,
    ...extra,
});
const COUNTS = { all_cnt: 3, not_connected_cnt: 0, in_communication_cnt: 1, send_sample_cnt: 0, in_cooperation_cnt: 0, cooperation_finished_cnt: 0, wait_order_cnt: 1, sale_order_cnt: 1 };
const crmAnswer = (rows, { total = rows.length, counts = COUNTS } = {}) => ({
    st: 0, code: 0, msg: '', log_id: 'testlog', data: { total, status_cnt: counts, author_list: rows },
});

test('crm-authors: the page\'s request, rows projected (money in fen, no contact / avatar / IM text), the page\'s status counters', async () => {
    const hidden = crmRow(3, { data_visible_status: 2, coop_status_info: { coop_status: 6, no_order_30d: true } });
    delete hidden.pay_gmv;
    delete hidden.pay_order_cnt;
    const fake = fakeTransport(() => crmAnswer([crmRow(1), crmRow(2, { coop_status_info: { coop_status: 2, sub_coop_status: 4, no_order_30d: false } }), hidden]));
    const r = await run(['buyin', 'crm-authors'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    const [req] = fake.sent;
    assert.equal(req.method, 'GET');
    assert.equal(p(req), '/alliance_crm_api/pc/manage/author_list');
    assert.deepEqual(q(req), { page: '1', page_size: '10' });
    assert.equal(req.body, null);
    const res = r.json();
    assert.equal(res.command, 'crm-authors');
    assert.deepEqual(res.statusCounts, {
        all: 3, notConnected: 0, inCommunication: 1, sendSample: 0, inCooperation: 0, cooperationFinished: 0, waitOrder: 1, saleOrder: 1,
    });
    assert.equal(res.total, 3);
    assert.equal(res.complete, true);
    assert.deepEqual(res.rows[0], {
        pairId: '2000000000000000001',
        author: {
            name: '测试达人1', awemeId: 'test1', authorUid: 'TESTTOKEN-1', deUid: '20000000001', categories: ['测试类目'], level: 3, fansNum: 5001, city: '测试城市', hasContact: false,
        },
        cooperation: { status: 7, statusName: '已出单', subStatus: 5, subStatusName: '首次合作', noOrder30d: false },
        follower: { id: '1' }, hasRemark: true, source: 3,
        sendSampleCnt: 2, bindCartProductCnt: 8, payProductCnt: 5, payOrderCnt: 4, payGmvFen: 250000, estimateCosFeeFen: 12345, estimateSettledGmvFen: 100000, settledOrderCnt: 3,
        dataVisibleStatus: 1, dataVisible: true, imStatus: 1, disabledSelect: false,
    });
    assert.equal(res.rows[1].author.hasContact, true);
    assert.deepEqual(res.rows[1].cooperation, { status: 2, statusName: '沟通中', subStatus: 4, subStatusName: '有意向', noOrder30d: false });
    // The page shows the payment amount only for status 1; the platform left the two fields out of that row: unknown, not 0.
    assert.equal(res.rows[2].payGmvFen, null);
    assert.equal(res.rows[2].payOrderCnt, null);
    assert.equal(res.rows[2].dataVisible, false);
    assert.equal(res.rows[2].dataVisibleStatus, 2);
    assert.equal(res.rows[2].cooperation.noOrder30d, true);
    assert.equal(res.rows[2].cooperation.subStatus, null);
    assert.equal(res.rows[2].cooperation.subStatusName, null);
    assert.equal(res.rows[2].sendSampleCnt, 2, 'the other numbers are shown by the page whatever the status');
    assert.doesNotMatch(r.out, /TEST-PHONE-VALUE|TEST-WECHAT-VALUE|avatar\.png|example\.invalid|测试提示|"contact"|测试备注|测试跟进人/);
});

test('crm-authors: every cooperation code is named as the page names it; an unknown code stays a number with a null name', async () => {
    const names = ['待建联', '沟通中', '已寄样', '合作中', '合作结束', '待出单', '已出单'];
    const rows = [1, 2, 3, 4, 5, 6, 7, 9].map((code, i) => crmRow(i + 1, { coop_status_info: { coop_status: code, sub_coop_status: code === 9 ? 99 : 3 } }));
    const r = await run(['buyin', 'crm-authors', '--page-size', '10'], fakeTransport(() => crmAnswer(rows)));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows.map((x) => x.cooperation.statusName), [...names, null]);
    assert.deepEqual(r.json().rows.map((x) => x.cooperation.status), [1, 2, 3, 4, 5, 6, 7, 9]);
    assert.equal(r.json().rows[7].cooperation.subStatus, 99);
    assert.equal(r.json().rows[7].cooperation.subStatusName, null);
    assert.equal(r.json().rows[0].cooperation.subStatusName, '无意向');
    // A code that is not a number is not named either (no prototype key, no numeric text is guessed at).
    const odd = [crmRow(1, { coop_status_info: { coop_status: 'constructor', sub_coop_status: 'toString' } }), crmRow(2, { coop_status_info: { coop_status: '7' } })];
    const s = await run(['buyin', 'crm-authors'], fakeTransport(() => crmAnswer(odd)));
    assert.equal(s.code, 0, s.err);
    assert.deepEqual(s.json().rows.map((x) => [x.cooperation.status, x.cooperation.statusName, x.cooperation.subStatusName]), [[null, null, null], [null, null, null]]);
});

test('crm-authors: a real 0, an empty string and a false stay as sent; a field the platform left out is null', async () => {
    const row = crmRow(1, { send_sample_cnt: 0, pay_gmv: 0, estimate_cos_fee: 0, remark: { str: '' }, disabled_select: false });
    delete row.follower;
    delete row.bind_cart_product_cnt;
    const r = await run(['buyin', 'crm-authors'], fakeTransport(() => crmAnswer([row])));
    assert.equal(r.code, 0, r.err);
    const [x] = r.json().rows;
    assert.equal(x.sendSampleCnt, 0);
    assert.equal(x.payGmvFen, 0);
    assert.equal(x.estimateCosFeeFen, 0);
    assert.equal(x.hasRemark, false, 'an empty remark is "there is no remark", not a missing value');
    assert.equal(x.disabledSelect, false);
    assert.equal(x.follower, null);
    assert.equal(x.bindCartProductCnt, null);
});

test('crm-authors: the remark\'s text and the follower\'s name stay out of the default output (free text staff type; a staff member\'s name) — hasRemark and the follower id say what exists, --raw has the rest', async () => {
    const noRemark = crmRow(4);
    delete noRemark.remark;
    const rows = [
        crmRow(1, { remark: { str: '微信 TEST-REMARK-WECHAT 电话 TEST-REMARK-PHONE' } }),
        crmRow(2, { remark: { str: '' } }),
        crmRow(3, { remark: { str: 123 } }),
        noRemark,
    ];
    const r = await run(['buyin', 'crm-authors', '--page-size', '10'], fakeTransport(() => crmAnswer(rows, { total: 4 })));
    assert.equal(r.code, 0, r.err);
    assert.doesNotMatch(r.out, /TEST-REMARK|测试跟进人|"remark"/);
    assert.deepEqual(r.json().rows.map((x) => x.hasRemark), [true, false, null, null], 'a text with content, an empty text, a value that is not a text, no remark at all');
    assert.deepEqual(r.json().rows[0].follower, { id: '1' });
    assert.equal('remark' in r.json().rows[0], false);
    assert.equal('name' in r.json().rows[0].follower, false);
    // The caller who asks for the whole answer gets it.
    const raw = await run(['buyin', 'crm-authors', '--raw'], fakeTransport(() => crmAnswer([rows[0]])));
    assert.match(raw.out, /TEST-REMARK-WECHAT/);
    assert.match(raw.out, /测试跟进人/);
    // The help says what is left out, and no longer lists the two as columns.
    assert.match(flat(crmAuthors.help), /hasRemark/);
    assert.match(flat(crmAuthors.help), /the remark's text/);
    assert.match(flat(crmAuthors.help), /the follower's name/);
    assert.doesNotMatch(flat(crmAuthors.help), /follower, remark,/);
});

test('crm-authors: a value of the wrong type is null in the projection, never passed on as it is (only pair_id is a key and is checked)', async () => {
    const odd = crmRow(1);
    Object.assign(odd.author, { name: { x: 1 }, aweme_id: 7, uid: { token: 'x' }, de_uid: 12345, category_list: 'x', author_level: '3', fans_num: '5', city: [] });
    odd.author.tag = { has_contact: 'yes' };
    odd.follower = { id: ['1'] };
    Object.assign(odd, { disabled_select: 'no', source: '3', send_sample_cnt: '2', pay_gmv: '250000' });
    const r = await run(['buyin', 'crm-authors'], fakeTransport(() => crmAnswer([odd])));
    assert.equal(r.code, 0, r.err);
    const [x] = r.json().rows;
    assert.equal(x.pairId, pairId(1));
    assert.deepEqual(x.author, { name: null, awemeId: null, authorUid: null, deUid: null, categories: null, level: null, fansNum: null, city: null, hasContact: null });
    assert.deepEqual(x.follower, { id: null });
    assert.deepEqual([x.disabledSelect, x.source, x.sendSampleCnt, x.payGmvFen], [null, null, null, null]);
});

test('crm-authors: a 达人库 that really answers an empty list is an empty result', async () => {
    const zero = Object.fromEntries(Object.keys(COUNTS).map((k) => [k, 0]));
    const fake = fakeTransport(() => crmAnswer([], { total: 0, counts: zero }));
    const r = await run(['buyin', 'crm-authors'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows, []);
    assert.equal(r.json().total, 0);
    assert.equal(r.json().complete, true);
    assert.equal(r.json().statusCounts.all, 0);
    assert.equal(fake.sent.length, 1);
});

test('crm-authors: a changed answer is SCHEMA_MISMATCH (exit 1), never an empty 达人库', async () => {
    const broken = {
        'author_list missing': (a) => { delete a.data.author_list; },
        'author_list is null': (a) => { a.data.author_list = null; },
        'author_list is an object': (a) => { a.data.author_list = {}; },
        'row without pair_id': (a) => { delete a.data.author_list[0].pair_id; },
        'row with empty pair_id': (a) => { a.data.author_list[0].pair_id = ''; },
        'pair_id is an object': (a) => { a.data.author_list[0].pair_id = { id: '1' }; },
        'pair_id is a list': (a) => { a.data.author_list[0].pair_id = ['1']; },
        'pair_id is a number (a 19-digit id would have lost digits in JSON.parse)': (a) => { a.data.author_list[0].pair_id = 2000000000000000001; },
        'total missing': (a) => { delete a.data.total; },
        'total is text': (a) => { a.data.total = 'three'; },
        'total is smaller than the rows of the same answer': (a) => { a.data.total = 0; },
        'status_cnt missing': (a) => { delete a.data.status_cnt; },
        'status_cnt is a list': (a) => { a.data.status_cnt = []; },
        'data missing': (a) => { delete a.data; },
        'data is a list': (a) => { a.data = []; },
    };
    for (const [label, mutate] of Object.entries(broken)) {
        const answer = crmAnswer([crmRow(1)]);
        mutate(answer);
        const r = await run(['buyin', 'crm-authors'], fakeTransport(() => answer));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.equal(r.out, '', label);
    }
});

test('crm-authors: a platform business error keeps its words (exit 1); a login answer is exit 77; an empty 200 is not an empty list', async () => {
    const busy = await run(['buyin', 'crm-authors'], fakeTransport(() => ({ st: 8001, code: 8001, msg: '达人库暂不可用', data: null })));
    assert.equal(busy.code, 1);
    assert.match(busy.err, /PLATFORM_ERROR.*code 8001 — 达人库暂不可用/);
    const login = await run(['buyin', 'crm-authors'], fakeTransport(() => ({ code: 4001, msg: '登录信息已失效，请重新登录' })));
    assert.equal(login.code, 77);
    assert.match(login.err, /SESSION_EXPIRED/);
    const blank = await run(['buyin', 'crm-authors'], fakeTransport(() => ''));
    assert.equal(blank.code, 1);
    assert.match(blank.err, /SCHEMA_MISMATCH.*empty 200 is how 百应 answers a request without the page signature/);
});

test('crm-authors: pages from 1 of 10, a short last page ends the read at the total, --limit / --max-pages / the default bound', async () => {
    const answer = (req) => {
        const page = Number(q(req).page);
        const size = Number(q(req).page_size);
        const rows = [];
        for (let i = (page - 1) * size + 1; i <= Math.min(page * size, 5); i += 1) rows.push(crmRow(i));
        return crmAnswer(rows, { total: 5 });
    };
    const a = fakeTransport(answer);
    const all = await run(['buyin', 'crm-authors', '--page-size', '2'], a);
    assert.equal(all.code, 0, all.err);
    assert.deepEqual(a.sent.map((x) => `${q(x).page}/${q(x).page_size}`), ['1/2', '2/2', '3/2']);
    assert.deepEqual(all.json().rows.map((x) => x.pairId), [1, 2, 3, 4, 5].map(pairId));
    assert.equal(all.json().complete, true);
    const big = (req) => crmAnswer([crmRow(Number(q(req).page) * 2 - 1), crmRow(Number(q(req).page) * 2)], { total: 500 });
    const b = fakeTransport(big);
    const limited = await run(['buyin', 'crm-authors', '--page-size', '2', '--limit', '3'], b);
    assert.equal(b.sent.length, 2);
    assert.equal(limited.json().returned, 3);
    assert.equal(limited.json().complete, false);
    const c = fakeTransport(big);
    await run(['buyin', 'crm-authors', '--page-size', '2'], c);
    assert.equal(c.sent.length, 5, 'a bare run is at most 5 requests');
    const d = fakeTransport(big);
    const capped = await run(['buyin', 'crm-authors', '--page-size', '2', '--max-pages', '2'], d);
    assert.equal(d.sent.length, 2);
    assert.equal(capped.json().complete, false);
});

test('crm-authors: a platform that ignores the page number is refused; overlapping rows are listed by pair_id', async () => {
    const same = fakeTransport(() => crmAnswer([crmRow(1), crmRow(2)], { total: 100 }));
    const a = await run(['buyin', 'crm-authors', '--page-size', '2'], same);
    assert.equal(a.code, 1);
    assert.match(a.err, /SCHEMA_MISMATCH.*page 2 opens with the same first row as page 1/);
    const overlap = fakeTransport((req) => crmAnswer(Number(q(req).page) === 1 ? [crmRow(1), crmRow(2)] : [crmRow(3), crmRow(2)], { total: 4 }));
    const b = await run(['buyin', 'crm-authors', '--page-size', '2'], overlap);
    assert.deepEqual(b.json().duplicateIds, [pairId(2)]);
    assert.equal(b.json().complete, false);
});

test('crm-authors: usage errors are raised before anything is sent', async () => {
    const cases = [['--page-size', '11'], ['--page-size', '0'], ['--limit', '0'], ['--limit', 'x'], ['--max-pages', '0'], ['--status', '1'], ['--transport', 'http', '--login-page']];
    for (const extra of cases) {
        const fake = fakeTransport(() => { throw new Error('must not send'); });
        const r = await run(['buyin', 'crm-authors', ...extra], fake);
        assert.equal(r.code, 2, extra.join(' '));
        assertNothingStarted(fake, extra.join(' '));
    }
});

test('crm-authors: --raw returns the platform\'s rows untouched (contact object and all — the caller asked for the whole answer)', async () => {
    const rows = [crmRow(1, { extra_field: 'kept' })];
    const r = await run(['buyin', 'crm-authors', '--raw'], fakeTransport(() => crmAnswer(rows)));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows, rows);
    assert.equal(r.json().statusCounts.saleOrder, 1);
});

test('crm-authors: help says what is left out and what is unverified', () => {
    assert.ok(crmAuthors.help.startsWith('dy buyin crm-authors — '));
    assert.match(crmAuthors.help.split('\n')[0], / \(read only\)$/);
    assert.match(flat(crmAuthors.help), /--transport <t>/);
    assert.match(flat(crmAuthors.help), /empty result means/);
    assert.match(flat(crmAuthors.help), /--page-size <n> rows per request \(default 10, at most 10/);
    assert.match(flat(crmAuthors.help), /--max-pages <n> stop after this many requests \(default 5\)/);
    assert.doesNotMatch(flat(crmAuthors.help), /default 50/);
    assert.match(flat(crmAuthors.help), /never fetches contact information/);
    assert.match(flat(crmAuthors.help), /not verified/);
});

test('crm-authors over HTTP: the same request through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['buyin']);
    const fetch = fakeFetch(() => crmAnswer([crmRow(1)]));
    const ok = await runHttp(['buyin', 'crm-authors', '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(ok.code, 0, ok.err);
    assert.equal(fetch.calls.length, 1);
    const url = new URL(fetch.calls[0].url);
    assert.equal(fetch.calls[0].method, 'GET');
    assert.equal(url.origin + url.pathname, 'https://buyin.jinritemai.com/alliance_crm_api/pc/manage/author_list');
    assert.deepEqual(Object.fromEntries(url.searchParams), { page: '1', page_size: '10' });
    assert.equal(fetch.calls[0].headers.cookie, 'sessionid=FAKE-SESSION-VALUE; csrf_session_id=FAKE-CSRF-VALUE');
    assert.equal(ok.json().transport.kind, 'http');
    assert.doesNotMatch(ok.out + ok.err, /FAKE-SESSION-VALUE|FAKE-CSRF-VALUE/);
    const blank = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const r = await runHttp(['buyin', 'crm-authors', '--transport', 'http', '--session-file', file], { fetch: blank, extra: { commands: COMMANDS } });
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH.*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(blank.calls.length, 1, 'no retry');
    assert.equal(r.out, '');
});

// ---- sample-status-counts --------------------------------------------------------------------------------------

const CODES = ['0', '1', '2', '3', '4', '5', '6', '7', '20', '21'];
const countAnswer = (over = {}) => ({
    st: 0, code: 0, msg: 'success', log_id: 'testlog', data: { count_info: { ...Object.fromEntries(CODES.map((c) => [c, 0])), ...over } },
});

test('sample-status-counts: the sample page\'s request, counters named by the page\'s enum, unnamed codes keep a null name', async () => {
    const fake = fakeTransport(() => countAnswer({ 0: 7, 2: 3, 6: 4, 20: 0 }));
    const r = await run(['buyin', 'sample-status-counts'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    const [req] = fake.sent;
    assert.equal(req.method, 'GET');
    assert.equal(p(req), '/apply_sample_pc_api/order/status_count');
    assert.deepEqual(q(req), { user_level: '-1', order_type: '3' });
    assert.deepEqual(Object.keys(q(req)), ['user_level', 'order_type'], 'no audit_first unless asked');
    const res = r.json();
    assert.equal(res.command, 'sample-status-counts');
    assert.deepEqual(res.scope, { orderType: 3, userLevel: -1, auditFirst: null });
    assert.deepEqual(res.counts, [
        { code: 0, name: 'ALL', count: 7 }, { code: 1, name: 'PendingApproved', count: 0 }, { code: 2, name: 'PendingSended', count: 3 },
        { code: 3, name: 'Sended', count: 0 }, { code: 4, name: 'PendingDeliver', count: 0 }, { code: 5, name: 'Completed', count: 0 },
        { code: 6, name: 'Cancelled', count: 4 }, { code: 7, name: 'NotCompleted', count: 0 }, { code: 20, name: null, count: 0 }, { code: 21, name: null, count: 0 },
    ]);
});

test('sample-status-counts: --audit-first false|true is sent after order_type as the page does; --all-types is the home widget\'s request', async () => {
    for (const value of ['false', 'true']) {
        const fake = fakeTransport(() => countAnswer());
        const r = await run(['buyin', 'sample-status-counts', '--audit-first', value], fake);
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(Object.entries(q(fake.sent[0])), [['user_level', '-1'], ['order_type', '3'], ['audit_first', value]]);
        assert.equal(r.json().scope.auditFirst, value === 'true');
    }
    const all = fakeTransport(() => countAnswer({ 0: 1 }));
    const r = await run(['buyin', 'sample-status-counts', '--all-types'], all);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(q(all.sent[0]), { ignore_type: 'true' });
    assert.deepEqual(r.json().scope, { allTypes: true });
});

test('sample-status-counts: the counters come back in code order whatever order the platform sent, and --raw is the whole answer', async () => {
    const answer = { st: 0, code: 0, msg: 'success', data: { count_info: { 21: 1, 3: 2, 0: 3, 20: 0 } } };
    const r = await run(['buyin', 'sample-status-counts'], fakeTransport(() => answer));
    assert.deepEqual(r.json().counts.map((c) => c.code), [0, 3, 20, 21]);
    assert.deepEqual(r.json().counts.map((c) => c.count), [3, 2, 0, 1]);
    const raw = await run(['buyin', 'sample-status-counts', '--raw'], fakeTransport(() => answer));
    assert.deepEqual(raw.json().response, answer);
    assert.equal(raw.json().counts, undefined);
    const zero = await run(['buyin', 'sample-status-counts'], fakeTransport(() => countAnswer()));
    assert.ok(zero.json().counts.every((c) => c.count === 0), 'an all-zero answer is an ordinary answer');
});

test('sample-status-counts: a changed answer is SCHEMA_MISMATCH — an answer without counters is not "no samples"', async () => {
    const broken = {
        'count_info missing': (a) => { delete a.data.count_info; },
        'count_info is a list': (a) => { a.data.count_info = [0, 0]; },
        'count_info is empty': (a) => { a.data.count_info = {}; },
        'count is text': (a) => { a.data.count_info['1'] = 'x'; },
        'count is null': (a) => { a.data.count_info['1'] = null; },
        'count is negative': (a) => { a.data.count_info['1'] = -1; },
        'count is a fraction': (a) => { a.data.count_info['1'] = 0.5; },
        'a key is not a status code': (a) => { a.data.count_info.all = 1; },
        'a key is a status code written another way ("01" next to "1": code 1 would be listed twice)': (a) => { a.data.count_info['01'] = 3; },
        'a key with a sign or an exponent': (a) => { a.data.count_info['+2'] = 3; },
        'a key beyond the safe integers': (a) => { a.data.count_info['99999999999999999999'] = 3; },
        'data missing': (a) => { delete a.data; },
    };
    for (const [label, mutate] of Object.entries(broken)) {
        const answer = countAnswer();
        mutate(answer);
        const r = await run(['buyin', 'sample-status-counts'], fakeTransport(() => answer));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.equal(r.out, '', label);
    }
});

test('sample-status-counts: platform errors keep their words, a login answer is 77, an empty 200 is not zero counters; usage errors send nothing', async () => {
    const busy = await run(['buyin', 'sample-status-counts'], fakeTransport(() => ({ st: 9101, code: 9101, msg: '样品服务繁忙', data: null })));
    assert.equal(busy.code, 1);
    assert.match(busy.err, /PLATFORM_ERROR.*code 9101 — 样品服务繁忙/);
    const login = await run(['buyin', 'sample-status-counts'], fakeTransport(() => ({ code: 4001, msg: '未登录，请重新登录' })));
    assert.equal(login.code, 77);
    const blank = await run(['buyin', 'sample-status-counts'], fakeTransport(() => ''));
    assert.equal(blank.code, 1);
    assert.match(blank.err, /SCHEMA_MISMATCH/);
    const cases = [['--audit-first', 'yes'], ['--audit-first', ''], ['--audit-first', 'TRUE'], ['--all-types', '--audit-first', 'true'], ['--order-type', '1'], ['--page-size', '5'], ['--transport', 'http', '--no-open']];
    for (const extra of cases) {
        const fake = fakeTransport(() => { throw new Error('must not send'); });
        const r = await run(['buyin', 'sample-status-counts', ...extra], fake);
        assert.equal(r.code, 2, extra.join(' '));
        assertNothingStarted(fake, extra.join(' '));
    }
});

test('sample-status-counts over HTTP: the same GET through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['buyin']);
    const fetch = fakeFetch(() => countAnswer());
    const ok = await runHttp(['buyin', 'sample-status-counts', '--all-types', '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(ok.code, 0, ok.err);
    assert.equal(fetch.calls.length, 1);
    const url = new URL(fetch.calls[0].url);
    assert.equal(url.origin + url.pathname, 'https://buyin.jinritemai.com/apply_sample_pc_api/order/status_count');
    assert.deepEqual(Object.fromEntries(url.searchParams), { ignore_type: 'true' });
    const blank = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const r = await runHttp(['buyin', 'sample-status-counts', '--transport', 'http', '--session-file', file], { fetch: blank, extra: { commands: COMMANDS } });
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH.*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(blank.calls.length, 1);
});

// ---- sample-orders ---------------------------------------------------------------------------------------------

const orderRow = (n, extra = {}) => ({
    order_info: { order_id: `TEST-ORDER-${n}`, order_type: 3, create_time: '2026-09-01 10:00:00', receiver_name: 'TEST-RECEIVER-NAME', receiver_phone: 'TEST-RECEIVER-PHONE', detail: { address_line: 'TEST-RECEIVER-ADDRESS' } },
    user_info: { user_id: `TEST-USER-${n}`, nick_name: '测试申请人', author_level: 2 },
    product_info: { product_id: 'TEST-PRODUCT', product_name: '测试商品', sku_num: 1 },
    is_remind: false, tag_info: [{ text: 'TEST-TAG' }], comment_score: null, ...extra,
});
const orderAnswer = (rows, { total = rows.length } = {}) => ({ st: 0, code: 0, msg: 'success', log_id: 'testlog', data: { orders: rows, total } });

test('sample-orders: the sample page\'s request (audit_first only when asked); a tab that really answers empty is an empty result', async () => {
    const fake = fakeTransport(() => orderAnswer([], { total: 0 }));
    const r = await run(['buyin', 'sample-orders'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    const [req] = fake.sent;
    assert.equal(req.method, 'GET');
    assert.equal(p(req), '/apply_sample_pc_api/order/list');
    assert.deepEqual(Object.entries(q(req)), [['page', '1'], ['pageSize', '10'], ['user_level', '-1'], ['status', '0'], ['order_type', '3']]);
    const res = r.json();
    assert.equal(res.command, 'sample-orders');
    assert.deepEqual(res.scope, { orderType: 3, status: 0, userLevel: -1, auditFirst: null });
    assert.deepEqual(res.rows, []);
    assert.equal(res.total, 0);
    assert.equal(res.complete, true);
    for (const value of ['false', 'true']) {
        const f = fakeTransport(() => orderAnswer([], { total: 0 }));
        const a = await run(['buyin', 'sample-orders', '--audit-first', value], f);
        assert.equal(a.code, 0, a.err);
        assert.deepEqual(Object.keys(q(f.sent[0])), ['page', 'pageSize', 'user_level', 'status', 'order_type', 'audit_first']);
        assert.equal(q(f.sent[0]).audit_first, value);
        assert.equal(a.json().scope.auditFirst, value === 'true');
    }
});

test('sample-orders: a row is never projected — the default rows are shapes (names and types, two levels, no value), --raw is the rows as sent', async () => {
    const rows = [orderRow(1), orderRow(2)];
    const r = await run(['buyin', 'sample-orders'], fakeTransport(() => orderAnswer(rows)));
    assert.equal(r.code, 0, r.err);
    assert.doesNotMatch(r.out, /TEST-|测试/, 'no value of any row reaches the default output');
    assert.deepEqual(r.json().rows[0], {
        comment_score: 'null', is_remind: 'boolean',
        order_info: { create_time: 'string', detail: 'object', order_id: 'string', order_type: 'number', receiver_name: 'string', receiver_phone: 'string' },
        product_info: { product_id: 'string', product_name: 'string', sku_num: 'number' },
        tag_info: 'list',
        user_info: { author_level: 'number', nick_name: 'string', user_id: 'string' },
    });
    assert.match(r.json().rowsAre, /shapes only/);
    assert.equal(r.json().returned, 2);
    assert.equal(r.json().total, 2);
    assert.equal(r.json().complete, true);
    const raw = await run(['buyin', 'sample-orders', '--raw'], fakeTransport(() => orderAnswer(rows)));
    assert.deepEqual(raw.json().rows, rows, 'the caller asked for the whole answer');
    assert.match(raw.out, /TEST-RECEIVER-NAME/);
    assert.match(raw.json().rowsAre, /as sent/);
});

test('sample-orders: pages of 10 from 1, --limit, --max-pages and the default bound; duplicates are reported as hashes, never as rows', async () => {
    const answer = (req) => {
        const page = Number(q(req).page);
        const size = Number(q(req).pageSize);
        const rows = [];
        for (let i = (page - 1) * size + 1; i <= Math.min(page * size, 25); i += 1) rows.push(orderRow(i));
        return orderAnswer(rows, { total: 25 });
    };
    const a = fakeTransport(answer);
    const all = await run(['buyin', 'sample-orders'], a);
    assert.deepEqual(a.sent.map((x) => `${q(x).page}/${q(x).pageSize}`), ['1/10', '2/10', '3/10']);
    assert.equal(all.json().returned, 25);
    assert.equal(all.json().complete, true);
    const big = (req) => orderAnswer([orderRow(Number(q(req).page) * 2 - 1), orderRow(Number(q(req).page) * 2)], { total: 500 });
    const b = fakeTransport(big);
    const limited = await run(['buyin', 'sample-orders', '--page-size', '2', '--limit', '3'], b);
    assert.equal(b.sent.length, 2);
    assert.equal(limited.json().returned, 3);
    assert.equal(limited.json().complete, false);
    const c = fakeTransport(big);
    await run(['buyin', 'sample-orders', '--page-size', '2'], c);
    assert.equal(c.sent.length, 5, 'a bare run is at most 5 requests');
    const overlap = fakeTransport((req) => orderAnswer(Number(q(req).page) === 1 ? [orderRow(1), orderRow(2)] : [orderRow(3), orderRow(2)], { total: 4 }));
    const d = await run(['buyin', 'sample-orders', '--page-size', '2'], overlap);
    assert.equal(d.json().duplicateIds.length, 1);
    assert.match(d.json().duplicateIds[0], /^[0-9a-f]{16}$/);
    assert.doesNotMatch(d.out, /TEST-|测试/);
    assert.equal(d.json().complete, false);
    const same = fakeTransport(() => orderAnswer([orderRow(1), orderRow(2)], { total: 100 }));
    const e = await run(['buyin', 'sample-orders', '--page-size', '2'], same);
    assert.equal(e.code, 1);
    assert.match(e.err, /SCHEMA_MISMATCH.*page 2 opens with the same first row as page 1/);
    assert.doesNotMatch(e.err, /TEST-|测试/, 'the error names no row content');
});

test('sample-orders: a changed answer is SCHEMA_MISMATCH', async () => {
    const broken = {
        'orders missing': (a) => { delete a.data.orders; },
        'orders is null': (a) => { a.data.orders = null; },
        'orders is an object': (a) => { a.data.orders = {}; },
        'row is a string': (a) => { a.data.orders[0] = 'x'; },
        'row is a list': (a) => { a.data.orders[0] = []; },
        'total missing': (a) => { delete a.data.total; },
        'total is text': (a) => { a.data.total = 'many'; },
        'total is smaller than the rows of the same answer': (a) => { a.data.total = 0; },
        'data missing': (a) => { delete a.data; },
        'data is a list': (a) => { a.data = []; },
    };
    for (const [label, mutate] of Object.entries(broken)) {
        const answer = orderAnswer([orderRow(1)]);
        mutate(answer);
        const r = await run(['buyin', 'sample-orders'], fakeTransport(() => answer));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.equal(r.out, '', label);
    }
});

test('sample-orders: platform errors keep their words, a login answer is 77, an empty 200 is not an empty list; usage errors send nothing', async () => {
    const busy = await run(['buyin', 'sample-orders'], fakeTransport(() => ({ st: 9102, code: 9102, msg: '样品列表暂不可用', data: null })));
    assert.equal(busy.code, 1);
    assert.match(busy.err, /PLATFORM_ERROR.*code 9102 — 样品列表暂不可用/);
    const login = await run(['buyin', 'sample-orders'], fakeTransport(() => ({ code: 4001, msg: '登录信息已失效，请重新登录' })));
    assert.equal(login.code, 77);
    const blank = await run(['buyin', 'sample-orders'], fakeTransport(() => ''));
    assert.equal(blank.code, 1);
    assert.match(blank.err, /SCHEMA_MISMATCH.*empty 200 is how 百应 answers a request without the page signature/);
    const cases = [['--audit-first', 'maybe'], ['--page-size', '11'], ['--page-size', '0'], ['--limit', '0'], ['--max-pages', 'x'], ['--status', '2'], ['--order-type', '1'], ['--transport', 'http', '--login-page']];
    for (const extra of cases) {
        const fake = fakeTransport(() => { throw new Error('must not send'); });
        const r = await run(['buyin', 'sample-orders', ...extra], fake);
        assert.equal(r.code, 2, extra.join(' '));
        assertNothingStarted(fake, extra.join(' '));
    }
});

test('sample-orders over HTTP: the same GET through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['buyin']);
    const fetch = fakeFetch(() => orderAnswer([], { total: 0 }));
    const ok = await runHttp(['buyin', 'sample-orders', '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(ok.code, 0, ok.err);
    assert.equal(fetch.calls.length, 1);
    const url = new URL(fetch.calls[0].url);
    assert.equal(url.origin + url.pathname, 'https://buyin.jinritemai.com/apply_sample_pc_api/order/list');
    assert.deepEqual(Object.fromEntries(url.searchParams), { page: '1', pageSize: '10', user_level: '-1', status: '0', order_type: '3' });
    const blank = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const r = await runHttp(['buyin', 'sample-orders', '--transport', 'http', '--session-file', file], { fetch: blank, extra: { commands: COMMANDS } });
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH/);
    assert.equal(blank.calls.length, 1);
});

test('sample-status-counts and sample-orders: help says what is unverified and what the default output leaves out', () => {
    for (const [name, mod] of [['sample-status-counts', sampleStatusCounts], ['sample-orders', sampleOrders]]) {
        assert.ok(mod.help.startsWith(`dy buyin ${name} — `), name);
        assert.match(mod.help.split('\n')[0], / \(read only\)$/, name);
        assert.match(flat(mod.help), /--transport <t>/, name);
        assert.match(flat(mod.help), /not verified/, name);
    }
    assert.match(flat(sampleOrders.help), /receiver/);
    assert.match(flat(sampleOrders.help), /shapes only/);
    assert.match(flat(sampleOrders.help), /empty result means/);
    assert.match(flat(sampleOrders.help), /--page-size <n> rows per request \(default 10, at most 10/);
    assert.match(flat(sampleOrders.help), /--max-pages <n> stop after this many requests \(default 5\)/);
    assert.doesNotMatch(flat(sampleOrders.help), /default 50/);
    assert.match(flat(sampleStatusCounts.help), /all-zero answer/);
});

// ---- a total the answer contradicts; every command closes what it makes ---------------------------------------------------

test('sample-orders and crm-authors: a total smaller than the rows of the same answer is refused (it would end the read at page 1 and call it complete)', async () => {
    const orders = fakeTransport(() => orderAnswer(Array.from({ length: 10 }, (_, i) => orderRow(i + 1)), { total: 0 }));
    const a = await run(['buyin', 'sample-orders'], orders);
    assert.equal(a.code, 1);
    assert.match(a.err, /SCHEMA_MISMATCH.*the answer holds 10 rows but reports a total of 0/);
    assert.doesNotMatch(a.err, /TEST-/, 'the error names no row content');
    assert.equal(a.out, '');
    assert.equal(orders.sent.length, 1);
    const crm = fakeTransport(() => crmAnswer([crmRow(1), crmRow(2), crmRow(3)], { total: 2 }));
    const b = await run(['buyin', 'crm-authors'], crm);
    assert.equal(b.code, 1);
    assert.match(b.err, /SCHEMA_MISMATCH.*the answer holds 3 rows but reports a total of 2/);
    assert.equal(b.out, '');
    // As many rows as the total is an ordinary answer: the boundary is "more rows than the total".
    const ok = await run(['buyin', 'crm-authors'], fakeTransport(() => crmAnswer([crmRow(1), crmRow(2)], { total: 2 })));
    assert.equal(ok.code, 0, ok.err);
    assert.equal(ok.json().complete, true);
});

test('every command makes one transport and closes it: after an answer, after a changed answer, after a platform error and after a login answer', async () => {
    const CASES = [
        [['crm-authors'], () => crmAnswer([crmRow(1)])],
        [['sample-status-counts'], () => countAnswer({ 0: 1 })],
        [['sample-orders'], () => orderAnswer([], { total: 0 })],
    ];
    const changed = { st: 0, code: 0, msg: '', data: {} }; // passes the JSON / business-code read, fails every page validator
    const refused = { st: 5001, code: 5001, msg: '测试拒绝', data: null }; // a platform business error
    const login = { code: 4001, msg: '登录信息已失效，请重新登录' };
    for (const [argv, good] of CASES) {
        const label = argv.join(' ');
        const kinds = [['an answer', good, 0], ['a changed answer', () => changed, 1], ['a platform error', () => refused, 1], ['a login answer', () => login, 77]];
        for (const [kind, answer, code] of kinds) {
            const fake = fakeTransport(answer);
            const r = await run(['buyin', ...argv], fake);
            assert.equal(r.code, code, `${label}: ${kind}: ${r.err}`);
            assert.equal(fake.made, 1, `${label}: ${kind}: one transport was made`);
            assert.equal(fake.closed, 1, `${label}: ${kind}: and it was closed`);
        }
    }
});
