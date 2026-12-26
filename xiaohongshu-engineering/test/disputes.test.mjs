// 投诉纠纷 (`disputes`): the two ticket pages of the app-merchant-ticket frontend, against a simulated platform that copies what the real one did (docs/VALIDATION.md §二十六):
// every tab of both pages answers `ok`, `entryList: []`, `total: 0` on the checked account; an unknown scope or type answers `ok` and empty too; page 0 is refused with business
// code 999. Because no ticket has ever been seen, the row shape and the filters' effect are unknown — what is asserted is what the command sends (method, path, query in the
// page's key order, signing), what it refuses before sending, what it reports as unverified, and that it never shows a ticket unless asked with --raw.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HttpTransport } from '../src/http.mjs';
import { normalizeSession } from '../src/session.mjs';
import { decodeXsCommon, profileForPath } from '../src/sign.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import {
    DISPUTE_PAGE_MAX, DISPUTE_TYPES, SCOPES, assertIssue, countQuery, disputeFilters, disputeFiltersChecked, disputeList, disputeQuery, issueList, issuesQuery, rowKeys, tabTexts, textsQuery, ticketTotal,
} from '../src/ark/disputes.mjs';
import * as disputesCmd from '../src/commands/disputes.mjs';
import { cli, fakeChrome } from './support/cli.mjs';

const session = normalizeSession({ cookie: 'a1=A1VALUE0123456789abc', a1: 'A1VALUE0123456789abc', b1: 'B1FINGERPRINT0123456', accessToken: 'AT-TOKEN0123456789' });

const ok = (data) => ({ code: 0, success: true, msg: 'ok', data });
const ISSUES = [
    { id: 1, ticketIssueNo: 'issue-root-1', issueName: '商品问题', parentNo: '-1', rootNo: 'issue-root-1', sortNumber: 1 },
    { id: 2, ticketIssueNo: 'issue-child-1', issueName: '质量问题', parentNo: 'issue-root-1', rootNo: 'issue-root-1', sortNumber: 2 },
    { id: 3, ticketIssueNo: 'issue-root-2', issueName: '发货问题', parentNo: '-1', rootNo: 'issue-root-2', sortNumber: 3 },
];
const TEXTS = [
    { tabIdentifier: 'WAIT_HANDLE', elements: [{ text: 'rule one', showFankui: false }, { text: 'rule two', showFankui: false }] },
    { tabIdentifier: 'HANDLED', elements: [{ text: 'handled rule', showFankui: false }] },
    { tabIdentifier: 'PLATFORM', elements: [{ text: 'platform rule', showFankui: false }] },
];
const BUYER = { nick: 'BUYER-NICK-ZZZ', words: 'the buyer says something ZZZ', phone: '13800009999' };
const ticket = (n, over = {}) => ({ ticketNumber: `T${n}`, packageId: `P80000000000000000${n}`, progressStatus: 'WAIT_SELLER_HANDLE', buyer: BUYER, createTime: '2026-09-20 10:00:00', ...over });

/** cfg.tickets: {"BEEN_APPEALED|WAIT_HANDLE": [rows], …}. */
function platform(cfg = {}) {
    return (r) => {
        const key = `${r.method} ${r.path}`;
        const q = Object.fromEntries(new URLSearchParams(r.search));
        if (key === 'GET cs/ticket/list/seller') {
            if (Number(q.pageNo) < 1) return { code: 999, success: false, msg: 'pageNum必须大于等于1' };
            const list = cfg.tickets?.[`${q.searchType}|${q.searchScope}`] ?? [];      // an unknown type or scope: ok, empty — like a real one with nothing behind it
            const page = list.slice((Number(q.pageNo) - 1) * Number(q.pageSize), Number(q.pageNo) * Number(q.pageSize));
            const data = { total: cfg.total ?? list.length };
            if (!cfg.noList) data.entryList = page;
            if (cfg.noTotal) delete data.total;
            return ok(data);
        }
        if (key === 'GET ticket_center/tab_texts') return ok({ texts: cfg.texts ?? TEXTS });
        if (key === 'GET cs/ticket/issues') return ok({ entryList: cfg.issues ?? ISSUES });
        throw new Error(`unexpected request ${key}`);
    };
}

function harness(handler) {
    const seen = [];
    const notes = [];
    const ctx = {
        env: {},
        note: (m) => notes.push(m),
        transportFactory: () => new HttpTransport({
            session, note: () => {},
            send: async (r) => {
                const u = new URL(r.url);
                const entry = { method: r.method, path: u.pathname.replace('/api/edith/', ''), search: u.search, rawBody: r.body ?? null, headers: r.headers, pathname: u.pathname };
                seen.push(entry);
                const answer = handler(entry);
                return { statusCode: 200, headers: {}, body: JSON.stringify(answer) };
            },
        }),
    };
    return { ctx, seen, notes };
}
const runWith = (opts, cfg) => { const h = harness(platform(cfg)); return disputesCmd.run(opts, h.ctx).then((out) => ({ out, h })); };
const failsWith = async (opts, cfg, check) => { const h = harness(platform(cfg)); await assert.rejects(() => disputesCmd.run(opts, h.ctx), check); return h; };
const usage = (e) => e.code === 'USAGE' && e.exitCode === 2;
const mismatch = (e) => e.code === 'SCHEMA_MISMATCH';

// ════════ the pure parts ════════

test('dispute filters: a type is required; scope, status, issue and after-sale number are the page\'s own — and each belongs to one page', () => {
    assert.throws(() => disputeFilters({}), (e) => usage(e) && /--type is required/.test(e.message));
    assert.throws(() => disputeFilters({ type: 'task' }), usage);
    const a = disputeFilters({ type: 'appeal' });
    assert.deepEqual([a.type.searchType, a.scope, a.status, a.orderId, a.ticketNo, a.aftersaleNo, a.issue], ['BEEN_APPEALED', 'WAIT_HANDLE', '', '', '', '', '']);
    const b = disputeFilters({ type: 'arbitration', scope: 'platform', status: 'SELLER_DUTY_FINISH', 'aftersale-no': 'R1', 'order-id': 'P1', 'ticket-no': 'T1' });
    assert.deepEqual([b.type.searchType, b.scope, b.status, b.aftersaleNo, b.orderId, b.ticketNo], ['AFTERSALE_ARBITRATION', 'PLATFORM', 'SELLER_DUTY_FINISH', 'R1', 'P1', 'T1']);
    assert.equal(disputeFilters({ type: ['appeal', 'arbitration'] }).typeName, 'arbitration', 'the last of a repeated option wins');
    for (const scope of ['WAIT_HANDLE', 'all', 'nope', '']) assert.throws(() => disputeFilters({ type: 'appeal', scope }), (e) => usage(e) && /empty list/.test(e.message), scope);
    // a status of the OTHER page is refused: the platform would answer an empty list, which looks like "none"
    assert.throws(() => disputeFilters({ type: 'appeal', status: 'SELLER_DUTY_FINISH' }), (e) => usage(e) && /not a progress state of 我被投诉/.test(e.message));
    assert.throws(() => disputeFilters({ type: 'arbitration', status: 'APPEAL_RIGHT_FINISH' }), (e) => usage(e) && /not a progress state of 售后纠纷/.test(e.message));
    assert.equal(disputeFilters({ type: 'appeal', status: 'APPEAL_RIGHT_FINISH' }).status, 'APPEAL_RIGHT_FINISH');
    assert.throws(() => disputeFilters({ type: 'appeal', 'aftersale-no': 'R1' }), (e) => usage(e) && /售后纠纷 only/.test(e.message));
    assert.throws(() => disputeFilters({ type: 'arbitration', issue: 'x' }), (e) => usage(e) && /我被投诉 only/.test(e.message));
    assert.throws(() => disputeFilters({ type: 'arbitration', issues: true }), usage);
    for (const bad of ['a b', 'a/b', '', 'x'.repeat(65), 'é']) assert.throws(() => disputeFilters({ type: 'appeal', 'order-id': bad }), usage, bad);
    assert.deepEqual(Object.keys(DISPUTE_TYPES), ['appeal', 'arbitration']);
    assert.deepEqual(SCOPES, { wait: 'WAIT_HANDLE', handled: 'HANDLED', platform: 'PLATFORM' });
});

test('the queries are the pages\': type, scope, page, size, then the filters asked for; page 0 is refused before sending (the platform refuses it), the page size is capped', () => {
    const f = disputeFilters({ type: 'appeal' });
    assert.equal(new URLSearchParams(disputeQuery(f, { page: 1, pageSize: 10 })).toString(), 'searchType=BEEN_APPEALED&searchScope=WAIT_HANDLE&pageNo=1&pageSize=10');
    const g = disputeFilters({ type: 'arbitration', scope: 'handled', status: 'DEFAULT_FINISH', 'aftersale-no': 'R1', 'order-id': 'P1', 'ticket-no': 'T1' });
    assert.deepEqual(Object.keys(disputeQuery(g, { page: 2, pageSize: 5 })), ['searchType', 'searchScope', 'pageNo', 'pageSize', 'packageId', 'ticketNumber', 'aftersaleTicketNo', 'progressStatus']);
    const h = disputeFilters({ type: 'appeal', issue: 'issue-root-1', status: 'USER_CANCEL_FINISH' });
    assert.deepEqual(Object.keys(disputeQuery(h, { page: 1, pageSize: 10 })).slice(4), ['progressStatus', 'ticketIssueNo']);
    for (const bad of [{ page: 0, pageSize: 10 }, { page: 1, pageSize: 0 }, { page: 1.5, pageSize: 10 }, { page: 1, pageSize: DISPUTE_PAGE_MAX + 1 }]) assert.throws(() => disputeQuery(f, bad), usage, JSON.stringify(bad));
    assert.deepEqual(countQuery(DISPUTE_TYPES.appeal, 'HANDLED'), { searchType: 'BEEN_APPEALED', searchScope: 'HANDLED', pageNo: 1, pageSize: 1 });
    assert.deepEqual(textsQuery(DISPUTE_TYPES.arbitration), { searchType: 'AFTERSALE_ARBITRATION' });
    assert.deepEqual(issuesQuery(DISPUTE_TYPES.appeal), { searchType: 'BEEN_APPEALED' });
});

test('the answers: the ticket list must be present (present-empty is a real empty result), the total a number, the dictionaries strict, the texts strings', () => {
    assert.deepEqual(disputeList({ entryList: [], total: 0 }), { rows: [], total: 0 });
    for (const bad of [undefined, null, [], {}, { total: 0 }, { entryList: null, total: 0 }, { entryList: {}, total: 0 }]) assert.throws(() => disputeList(bad), mismatch, JSON.stringify(bad));
    assert.equal(ticketTotal({ entryList: [], total: 3 }), 3);
    assert.equal(ticketTotal({ entryList: [], total: '4' }), 4, 'a numeric string is a row count (src/paging.mjs)');
    for (const bad of [{ entryList: [] }, { entryList: [], total: null }, { entryList: [], total: -1 }, { entryList: [], total: 'x' }, { entryList: [], total: NaN }]) assert.throws(() => ticketTotal(bad), mismatch, JSON.stringify(bad));
    assert.deepEqual(rowKeys([{ b: 1, a: 2 }, { c: 3 }, null, 'x']), ['a', 'b', 'c'], 'key names only, sorted');
    assert.deepEqual(rowKeys([]), []);
    const issues = issueList({ entryList: ISSUES });
    assert.deepEqual(issues[1], { ticketIssueNo: 'issue-child-1', issueName: '质量问题', parentNo: 'issue-root-1', rootNo: 'issue-root-1' });
    for (const bad of [undefined, {}, { entryList: null }, { entryList: [{ issueName: 'x' }] }, { entryList: [{ ticketIssueNo: 'a' }] }, { entryList: [{ ticketIssueNo: '', issueName: 'x' }] }, { entryList: [null] },
        { entryList: [{ ticketIssueNo: 'a', issueName: 'x' }, { ticketIssueNo: 'a', issueName: 'y' }] }]) assert.throws(() => issueList(bad), mismatch, JSON.stringify(bad));
    assert.deepEqual(assertIssue('issue-root-2', issues), 'issue-root-2');
    assert.throws(() => assertIssue('nope', issues), (e) => usage(e) && /not in the platform's issue list/.test(e.message));
    assert.deepEqual(tabTexts({ texts: TEXTS }), { WAIT_HANDLE: ['rule one', 'rule two'], HANDLED: ['handled rule'], PLATFORM: ['platform rule'] });
    for (const bad of [undefined, {}, { texts: null }, { texts: [{ tabIdentifier: 'A' }] }, { texts: [{ elements: [] }] }, { texts: [{ tabIdentifier: 'A', elements: [{ text: 5 }] }] }, { texts: [null] }]) assert.throws(() => tabTexts(bad), mismatch, JSON.stringify(bad));
});

test('every filter that was asked for is reported as unverified — no row of these lists has ever been seen, and an ignored parameter looks like a filter that matched nothing', () => {
    const f = disputeFilters({ type: 'appeal', status: 'USER_CANCEL_FINISH', 'order-id': 'P1', issue: 'issue-root-1' });
    const e = disputeFiltersChecked(f, 0);
    assert.deepEqual(e.map((x) => x.filter), ['scope', 'order id', 'progress status', 'issue']);
    assert.ok(e.every((x) => x.verdict === 'unverified' && x.rows_checked === 0));
    assert.deepEqual(e[0].unverifiable.map((u) => u.reason), ['no_row_check', 'no_rows']);
    assert.deepEqual(disputeFiltersChecked(f, 2)[0].unverifiable.map((u) => u.reason), ['no_row_check'], 'with rows the reason is that no rule exists, not that there were none');
});

// ════════ the command ════════

test('disputes --type appeal: one GET in the page\'s exact form, signed as app-merchant-ticket; nothing else is sent', async () => {
    const { out, h } = await runWith({ type: 'appeal' }, {});
    assert.deepEqual(h.seen.map((r) => `${r.method} ${r.path}${r.search}`), ['GET cs/ticket/list/seller?searchType=BEEN_APPEALED&searchScope=WAIT_HANDLE&pageNo=1&pageSize=10']);
    assert.equal(h.seen[0].rawBody, null, 'a GET has no body');
    const c = decodeXsCommon(h.seen[0].headers['x-s-common']);
    assert.deepEqual([c.x1, c.x3, c.x4, c.x11], ['4.1.5-2', 'app-merchant-ticket', '1.0.4', 'lite']);
    assert.ok(h.seen[0].headers['x-s'] && h.seen[0].headers['x-t'] && h.seen[0].headers.authorization);
    const r = out.result;
    assert.deepEqual([r.type.name, r.scope.name, r.total, r.read, r.complete, r.stop, r.rowKeys], ['appeal', 'wait', 0, 0, true, 'empty-page', []]);
    assert.equal(out.sensitive, false);
    assert.equal('tickets' in r, false);
    assert.equal(r.filtersChecked[0].verdict, 'unverified');
});

test('disputes: the three tabs and both pages send their own type and scope; the filters go out in the page\'s key order', async () => {
    for (const scope of ['wait', 'handled', 'platform']) {
        const { h } = await runWith({ type: 'arbitration', scope }, {});
        assert.equal(new URLSearchParams(h.seen[0].search).get('searchScope'), SCOPES[scope]);
        assert.equal(new URLSearchParams(h.seen[0].search).get('searchType'), 'AFTERSALE_ARBITRATION');
    }
    const { h } = await runWith({ type: 'arbitration', status: 'DEFAULT_FINISH', 'aftersale-no': 'R1', 'order-id': 'P1', 'ticket-no': 'T1' }, {});
    assert.equal(h.seen[0].search, '?searchType=AFTERSALE_ARBITRATION&searchScope=WAIT_HANDLE&pageNo=1&pageSize=10&packageId=P1&ticketNumber=T1&aftersaleTicketNo=R1&progressStatus=DEFAULT_FINISH');
});

test('disputes never shows a ticket by default — the buyer\'s words and phone are not in the output; --raw returns them, sensitive and warned; the key names are always reported', async () => {
    const tickets = { 'BEEN_APPEALED|WAIT_HANDLE': [ticket(1), ticket(2)] };
    const { out } = await runWith({ type: 'appeal' }, { tickets });
    const text = JSON.stringify(out.result);
    for (const secret of ['BUYER-NICK-ZZZ', 'the buyer says something ZZZ', '13800009999', 'P800000000000000001']) assert.equal(text.includes(secret), false, secret);
    assert.deepEqual([out.result.total, out.result.read, out.result.complete], [2, 2, true]);
    assert.deepEqual(out.result.rowKeys, ['buyer', 'createTime', 'packageId', 'progressStatus', 'ticketNumber']);
    assert.match(out.result.note, /not shown/);
    assert.equal(out.sensitive, false);
    assert.deepEqual(out.result.filtersChecked[0].unverifiable.map((u) => u.reason), ['no_row_check'], 'rows came back and no rule exists to check the scope on them');
    const raw = await runWith({ type: 'appeal', raw: true }, { tickets });
    assert.equal(raw.out.sensitive, true);
    assert.equal(raw.out.result.tickets.length, 2);
    assert.ok(JSON.stringify(raw.out.result.tickets).includes('the buyer says something ZZZ'));
    assert.ok(raw.h.notes.some((n) => /\[RAW\]/.test(n)));
});

test('disputes --counts reads the three tabs with page size 1 and no filter; --texts and --issues add the dictionaries; the issue list is asked for 我被投诉 only', async () => {
    const tickets = { 'BEEN_APPEALED|WAIT_HANDLE': [ticket(1)], 'BEEN_APPEALED|HANDLED': [ticket(2), ticket(3)] };
    const { out, h } = await runWith({ type: 'appeal', counts: true, texts: true, issues: true, status: 'USER_CANCEL_FINISH' }, { tickets });
    assert.deepEqual(h.seen.map((r) => `${r.path}${r.search}`), [
        'cs/ticket/issues?searchType=BEEN_APPEALED',
        'cs/ticket/list/seller?searchType=BEEN_APPEALED&searchScope=WAIT_HANDLE&pageNo=1&pageSize=10&progressStatus=USER_CANCEL_FINISH',
        'cs/ticket/list/seller?searchType=BEEN_APPEALED&searchScope=WAIT_HANDLE&pageNo=1&pageSize=1',
        'cs/ticket/list/seller?searchType=BEEN_APPEALED&searchScope=HANDLED&pageNo=1&pageSize=1',
        'cs/ticket/list/seller?searchType=BEEN_APPEALED&searchScope=PLATFORM&pageNo=1&pageSize=1',
        'ticket_center/tab_texts?searchType=BEEN_APPEALED',
    ]);
    assert.deepEqual(out.result.counts, { wait: 1, handled: 2, platform: 0 });
    assert.deepEqual(Object.keys(out.result.texts), ['WAIT_HANDLE', 'HANDLED', 'PLATFORM']);
    assert.equal(out.result.issues.length, 3);
    const arb = await runWith({ type: 'arbitration', counts: true, texts: true }, {});
    assert.equal(arb.h.seen.some((r) => r.path === 'cs/ticket/issues'), false);
    assert.deepEqual(arb.out.result.counts, { wait: 0, handled: 0, platform: 0 });
});

test('disputes --issue: the code is checked against the platform\'s own list BEFORE the ticket list is asked; an unknown code is refused (it would answer ok and empty)', async () => {
    const h = await failsWith({ type: 'appeal', issue: 'nosuch' }, {}, (e) => usage(e) && /not in the platform's issue list/.test(e.message));
    assert.deepEqual(h.seen.map((r) => r.path), ['cs/ticket/issues']);
    const good = await runWith({ type: 'appeal', issue: 'issue-child-1' }, {});
    assert.deepEqual(good.h.seen.map((r) => r.path), ['cs/ticket/issues', 'cs/ticket/list/seller']);
    assert.equal(new URLSearchParams(good.h.seen[1].search).get('ticketIssueNo'), 'issue-child-1');
});

test('disputes: usage errors are refused before anything is sent', async () => {
    for (const opts of [{}, { type: 'x' }, { type: 'appeal', scope: 'all' }, { type: 'appeal', status: 'DEFAULT_FINISH' }, { type: 'arbitration', issue: 'x' }, { type: 'appeal', 'aftersale-no': 'R1' },
        { type: 'appeal', 'order-id': 'a b' }, { type: 'arbitration', issues: true }, { type: 'appeal', 'page-size': '0' }, { type: 'appeal', 'page-size': '101' }, { type: 'appeal', pages: '0' }]) {
        const h = await failsWith(opts, {}, usage);
        assert.equal(h.seen.length, 0, JSON.stringify(opts));
    }
});

test('disputes: a list or total that is missing is a changed answer, never "no tickets"; the platform\'s refusal of page 0 is reported, not swallowed', async () => {
    await failsWith({ type: 'appeal' }, { noList: true }, (e) => mismatch(e) && /entryList/.test(e.message));
    await failsWith({ type: 'appeal' }, { noTotal: true }, (e) => mismatch(e) && /no usable row total/.test(e.message));
    await failsWith({ type: 'appeal', counts: true }, { noTotal: true }, mismatch);
    const h = harness(() => ok({ texts: 'x' }));
    await assert.rejects(() => disputesCmd.run({ type: 'appeal', texts: true }, h.ctx), mismatch);
});

test('disputes --all pages through the tickets; a page limit stops the read and says it is not complete', async () => {
    const many = Array.from({ length: 5 }, (_, i) => ticket(i + 1));
    const { out, h } = await runWith({ type: 'appeal', 'page-size': '2', all: true }, { tickets: { 'BEEN_APPEALED|WAIT_HANDLE': many } });
    assert.deepEqual([out.result.total, out.result.read, out.result.pages, out.result.complete], [5, 5, 3, true]);
    assert.deepEqual(h.seen.map((r) => new URLSearchParams(r.search).get('pageNo')), ['1', '2', '3']);
    const one = await runWith({ type: 'appeal', 'page-size': '2' }, { tickets: { 'BEEN_APPEALED|WAIT_HANDLE': many } });
    assert.deepEqual([one.out.result.read, one.out.result.complete, one.out.result.stop], [2, false, 'page-cap']);
    assert.ok(one.h.notes.some((n) => /\[INCOMPLETE\]/.test(n)));
});

test('the signing profile: md5 with its own X-S-Common (x3 app-merchant-ticket), chosen by path for the ticket calls only — the customer-service widget\'s own calls are not signed as it', () => {
    assert.deepEqual(profileForPath('/api/edith/cs/ticket/list/seller'), { appId: 'app-merchant-ticket', guessed: false });
    assert.deepEqual(profileForPath('/api/edith/cs/ticket/issues'), { appId: 'app-merchant-ticket', guessed: false });
    assert.deepEqual(profileForPath('/api/edith/ticket_center/tab_texts'), { appId: 'app-merchant-ticket', guessed: false });
    for (const widget of ['/api/edith/cs/im_token', '/api/edith/cs/pc/tools', '/api/edith/cs/check_help_cs', '/api/edith/cs/fe/apollo']) assert.equal(profileForPath(widget).guessed, true, widget);
});

// ════════ over HTTP on a session file, no browser ════════

function sessionFile(body) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xhs-disputes-'));
    const f = path.join(dir, 'session.json');
    fs.writeFileSync(f, typeof body === 'string' ? body : JSON.stringify(body), { mode: 0o600 });
    return f;
}
const GOOD = { session: { cookie: 'a1=A1VALUE0123456789abc; web_session=WEBSESSION0123456789', a1: 'A1VALUE0123456789abc', b1: 'B1FINGERPRINT0123456', accessToken: 'AT-TOKEN0123456789' } };

test('disputes runs over HTTP on a session file without touching the browser: signed by this process as app-merchant-ticket, the session\'s cookie sent, 401 is a lost login (77)', async () => {
    const chrome = await fakeChrome();
    try {
        const sent = [];
        const handler = platform();
        const ctx = { env: { XHS_CDP_ENDPOINT: chrome.endpoint }, note() {}, httpSend: async (r) => {
            const u = new URL(r.url);
            const entry = { method: r.method, path: u.pathname.replace('/api/edith/', ''), search: u.search, headers: r.headers };
            sent.push(entry);
            return { statusCode: 200, headers: {}, body: JSON.stringify(handler(entry)) };
        } };
        const file = sessionFile(GOOD);
        const res = await disputesCmd.run({ type: 'appeal', counts: true, texts: true, issues: true, transport: 'http', 'session-file': file }, ctx);
        assert.deepEqual(res.result.counts, { wait: 0, handled: 0, platform: 0 });
        for (const r of sent) {
            assert.ok(r.headers['x-s'] && r.headers['x-s-common'] && r.headers['x-t'], `${r.path}: md5 apps are signed by this process`);
            assert.equal(decodeXsCommon(r.headers['x-s-common']).x3, 'app-merchant-ticket');
            assert.ok(r.headers.cookie.includes('a1=A1VALUE0123456789abc'));
        }
        assert.equal(chrome.count(), 0, 'the debugging port was not touched');
        const refused = { env: { XHS_CDP_ENDPOINT: chrome.endpoint }, note() {}, httpSend: async () => ({ statusCode: 401, headers: {}, body: '' }) };
        await assert.rejects(() => disputesCmd.run({ type: 'arbitration', transport: 'http', 'session-file': file }, refused), (e) => e.code === 'SESSION_EXPIRED' && e.exitCode === 77);
        assert.equal(chrome.count(), 0);
    } finally { await chrome.close(); }
});

test('through the CLI: a bad request exits 2 without connecting to the browser, and the command is listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['disputes'], ['disputes', '--type', 'task'], ['disputes', '--type', 'appeal', '--scope', 'all'], ['disputes', '--type', 'appeal', '--status', 'DEFAULT_FINISH'], ['disputes', '--type', 'arbitration', '--issue', 'x']]) {
            const r = await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint });
            assert.equal(r.code, 2, argv.join(' '));
            assert.match(r.stderr, /\[USAGE\]/);
        }
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /disputes +投诉纠纷/);
        const h = await cli(['disputes', '--help'], {});
        assert.equal(h.code, 0);
        assert.match(h.stdout, /read only/);
    } finally { await chrome.close(); }
});

// ════════ what this command must never do ════════

test('disputes builds no write: no answer, no ticket creation, no upload — the source names none, and their calls are not reads', () => {
    for (const f of ['../src/ark/disputes.mjs', '../src/commands/disputes.mjs']) {
        const src = fs.readFileSync(new URL(f, import.meta.url), 'utf8').split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
        for (const forbidden of [/node\/finish/, /ticket\/create/, /upload\/web/, /callPlatform\(/, /\.request\(/, /method: 'POST'/, /method: 'PUT'/, /decrypt/, /plaintext/]) assert.equal(forbidden.test(src), false, `${f} mentions ${forbidden}`);
    }
    for (const w of ['cs/ticket/node/finish', 'cs/ticket/create', 'upload/web/permit']) assert.equal(isReadRequest('POST', `/api/edith/${w}`), false, `POST ${w}`);
});
