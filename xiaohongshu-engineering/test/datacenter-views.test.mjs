// The 数据中心 named views (src/ark/datacenter-views.mjs) against the requests the pages really sent (test/fixtures/datacenter-page-requests.json: 13 pages captured 2026-09-29 and 11
// more 2026-10-08, one capture per page, account ids masked; test/fixtures/datacenter-endpoint-requests.json: the requests of the pages that read endpoints of their own). Every request
// a view builds must be one of those — same blocks, same filters, same paging and sort, the multi-block form with `type` in the body — and every request the pages sent that no view
// builds is listed here with the reason it is not a view (a drill-down a click opens, a page-internal status block).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { COMMANDS, bindSelected, planRequests, selectSections, selectsOf, viewOf } from '../src/ark/datacenter-views.mjs';
import { ENDPOINTS } from '../src/ark/datacenter-endpoints.mjs';

const PAGES = JSON.parse(fs.readFileSync(new URL('./fixtures/datacenter-page-requests.json', import.meta.url), 'utf8'));
const ENDPOINT_PAGES = JSON.parse(fs.readFileSync(new URL('./fixtures/datacenter-endpoint-requests.json', import.meta.url), 'utf8'));
const NOW = new Date('2026-09-29T08:00:00Z');                                   // Beijing 16:00 on 2026-09-29: the last day with data is 2026-09-28

const same = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));
const canon = (v) => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
const asPage = (r) => ({ query: r.query, body: r.body });

/**
 * How each view is asked so that its requests are the ones the page sent on load: the date the page used, --account for the account view (the fixture masks the id), --anchor for the
 * anchor view with the row the page took the anchor's type from (masked id ID02, 带货 = 2).
 */
const RUNS = [
    ['trade-data', 'deal', { date: 'recent_7', trend: true }],
    ['trade-data', 'account', { date: 'recent_7', trend: true }],
    ['trade-data', 'account', { date: 'recent_7', trend: true, params: { account: 'ID01' } }],
    ['trade-data', 'cps', { date: 'recent_7', trend: true }],
    ['trade-data', 'orders', { date: 'recent_1' }],
    ['trade-data', 'refund', { date: 'recent_7', trend: true }],
    ['trade-data', 'refund-pay', { date: 'recent_7', trend: true }],
    ['traffic-data', 'overview', { date: 'recent_30', trend: true }],
    ['search-data', 'overview', { date: 'recent_7', trend: true }],
    ['search-data', 'words', { date: 'recent_7' }],
    ['service-data', 'comment', { date: 'recent_7', trend: true }],
    ['service-data', 'aftersale', { date: 'recent_7', trend: true }],
    ['service-data', 'logistics', { date: 'recent_7', trend: true }],
    ['service-data', 'customer', { week: '2026-09-28', trend: true }],
    ['goods-data', 'category', { date: 'recent_1' }],
    ['note-data', 'goods', { date: 'recent_1', trend: true }],
    ['note-data', 'cooperate', { date: 'recent_30', trend: true }],
    ['note-data', 'blue-link', { date: 'recent_7', trend: true }],
    ['live-data', 'sessions', { date: 'now' }],
    ['live-data', 'overview', { date: 'recent_7', trend: true }],
    ['live-data', 'anchors', { date: 'recent_7' }],
    ['live-data', 'anchors', { date: 'recent_7', params: { anchor: 'ID02' } }, { anchorId: 'ID02', anchorType: 2 }],
    ['fair-data', 'overview', { date: 'recent_7', trend: true }],
    ['store-data', 'homepage', { date: 'recent_1', trend: true }],
    ['store-data', 'group-chat', { date: 'recent_7', trend: true }],
    ['shop-data', 'overview', { date: 'recent_30', trend: true }],
    ['item-data', 'overview', { date: 'recent_7', trend: true }],
];

/** The block requests of every run (an anchor run bound to its row, as the runner does after reading the anchor list); endpoint requests are held to their own fixture below. */
function builtRequests() {
    const out = [];
    for (const [command, name, opts, row] of RUNS) {
        const view = viewOf(command, name);
        const plan = planRequests(view, opts, NOW);
        if (row) bindSelected(plan, view.select, row);
        for (const r of plan) if (!r.endpoint) out.push({ command, name, r });
    }
    return out;
}

/** What the pages sent that no view builds, by the block it asks for (first block of the request), and why. */
const NOT_VIEWS = {
    sellerDealCarrierAccountList: 'drill-down: the 载体构成 tab\'s account list for one carrier (the account has none)',
    sellerRefundCarrierAccountList: 'drill-down: the 载体 tab\'s account list for one carrier (the account has none)',
    sellerRefundDiscoveryListByPayTime: 'drill-down: the 笔记 carrier tab (the account has none)',
    sellerSearchCarrierUserListV2: 'drill-down: the author list per account type (the account has none)',
    seller2TabRefundFilterList: 'the 市集 page\'s refund-reason filter options (the refund list itself is asked on click)',
    'seller2TabDataOverall,seller2TabDataOverall,seller2TabDataOverall,seller2TabDataOverall': 'the 市集 page asks its four carriers in one request (the same block four times); the answer does not say which block is which carrier, so the view asks each alone (fair-data carriers, split)',
    'commentDataOverall,commentDataOverall,commentDataOverall,commentDataOverall': 'the page asks the same overall block four times for its four cards (same answer); one read is enough',
};

test('every request a view builds is a request a page sent — blocks, filters, paging, sort, the multi-block form', () => {
    const sent = PAGES.map(asPage);
    let built = 0;
    let split = 0;
    for (const { command, name, r } of builtRequests()) {
        built += 1;
        const hit = sent.find((p) => same(p, { query: r.query, body: r.body }));
        if (hit) continue;
        // a split request (one carrier of the 市集 page): its block element is one the page sent in its four-carrier request, and its form is the page's own form for that block alone
        assert.ok(r.part !== undefined, `${command} --view ${name} section ${r.section.name}: no page request equals\n${JSON.stringify({ query: r.query, body: r.body })}`);
        const [element] = r.body.requestBody.blockElements;
        assert.ok(sent.some((p) => p.body.requestBody.blockElements.length > 1 && p.body.requestBody.blockElements.some((e) => same(e, element))), `${r.part}: the element is one of the page's`);
        assert.ok(sent.some((p) => p.query.type === r.query.type && p.body.requestBody.blockElements.length === 1 && p.body.type === r.body.type), `${r.part}: the single-block form is the page's`);
        split += 1;
    }
    assert.ok(built >= 60, `${built} requests built`);
    assert.equal(split, 3, 'the 笔记 / 直播 / 商卡 carriers are the split requests (全部 is the page\'s own single request)');
});

test('every endpoint request a view builds is the request its page sent: method, path, query, body', () => {
    // the category options are asked for "yesterday": planned on the day the page was captured (2026-10-08 Beijing)
    const runs = [['goods-data', 'realtime', {}], ['store-data', 'homepage', { date: 'recent_1' }], ['market-data', 'live-rank', {}], ['shop-data', 'realtime', {}],
        ['item-data', 'overview', { params: { category: 'X' } }, new Date('2026-10-08T06:00:00Z')]];
    const built = [];
    for (const [command, name, opts, at] of runs) for (const r of planRequests(viewOf(command, name), opts, at ?? NOW)) if (r.endpoint) built.push(r);
    assert.equal(built.length, 9);
    const asSent = (r) => ({ method: r.method, path: r.path.replace(/^edith:/, '/api/edith'), query: Object.fromEntries(Object.entries(r.query ?? {}).map(([k, v]) => [k, String(v)])), body: r.body ?? null });
    for (const r of built) {
        const hit = ENDPOINT_PAGES.find((p) => same({ method: p.method, path: p.path, query: p.query, body: p.body }, asSent(r)));
        assert.ok(hit, `${r.section.name}: no page request equals ${JSON.stringify(asSent(r))}`);
    }
    // every endpoint request a page sent is built, but the 实时商品 page's first request (before its table applies its default sort): the same list unsorted
    const missing = ENDPOINT_PAGES.filter((p) => !built.some((r) => same({ method: p.method, path: p.path, query: p.query, body: p.body }, asSent(r))));
    assert.deepEqual(missing.map((p) => `${p.path} ${JSON.stringify(p.query)}`), ['/api/edith/business_data/realtime_item_v2 {"displayViewType":"2","pageNo":"1","pageSize":"10","total":"0","filterValue":""}']);
    for (const key of Object.keys(ENDPOINTS)) assert.ok(built.some((r) => r.endpoint === key), `${key} is built by a view`);
});

test('every request the pages sent is either built by a view or explained as not a view', () => {
    const built = builtRequests().map(({ r }) => ({ query: r.query, body: r.body }));
    const missing = [];
    for (const p of PAGES) {
        if (built.some((b) => same(b, asPage(p)))) continue;
        const first = p.query.type;
        if (NOT_VIEWS[first]) continue;
        missing.push(`${p.page} ${first} ${JSON.stringify(p.body).slice(0, 220)}`);
    }
    // the page's own variants of a request a view does build (another page size, no sort, another selection) are the same block asked another way: not a second view
    const variants = missing.filter((m) => PAGES.some((p) => built.some((b) => b.query.type === p.query.type) && m.includes(p.query.type)));
    const unexplained = missing.filter((m) => !variants.includes(m));
    assert.deepEqual(unexplained, [], `page requests no view builds and no NOT_VIEWS entry explains:\n${unexplained.join('\n')}`);
});

test('the variants the pages send of a request a view builds differ only in what the user picks: size, sort, the customer period', () => {
    const built = builtRequests().map(({ r }) => ({ query: r.query, body: r.body }));
    const differs = [];
    for (const p of PAGES) {
        if (built.some((b) => same(b, asPage(p)))) continue;
        const twin = built.filter((b) => b.query.type === p.query.type)
            .find((b) => JSON.stringify(b.body.requestBody.blockElements.map((e) => e.blockKey)) === JSON.stringify(p.body.requestBody.blockElements.map((e) => e.blockKey)));
        if (!twin) continue;
        const strip = (body) => body.requestBody.blockElements.map(({ page, size, orderBy, filterMap, ...rest }) => ({ ...rest, filterMap: { ...filterMap, dateType: undefined, dateSelectType: undefined, date: undefined } }));
        if (!same(strip(twin.body), strip(p.body))) differs.push(`${p.query.type}: ${JSON.stringify(strip(p.body))}`);
    }
    // the one request that is the same block asked for another purpose: the account list of the refund page asked WHOLE (size 100, no sort, no refund type) for its account selector
    const wholeList = differs.filter((d) => d.startsWith('sellerRefundAccountListByPayTime:'));
    assert.equal(wholeList.length, 1, 'the selector\'s whole-list request is the one known variant');
    assert.deepEqual(differs.filter((d) => !wholeList.includes(d)), [], differs.join('\n'));
});

test('a trend is only read with --trend; without it the request is the overall block alone (a form the page also sends)', () => {
    const view = viewOf('trade-data', 'refund');
    const plain = planRequests(view, { date: 'recent_7', sections: ['overall'] }, NOW);
    assert.equal(plain.length, 1);
    assert.deepEqual(plain[0].body, { requestBody: { blockElements: [{ blockKey: 'sellerRefundOverallSumData', filterMap: { dateSelectType: 'recent_7', dateType: 2, sellerManageType: 'all' } }] } });
    assert.deepEqual(plain[0].query, { type: 'sellerRefundOverallSumData' });
    const withTrend = planRequests(view, { date: 'recent_7', sections: ['overall'], trend: true }, NOW);
    assert.deepEqual(withTrend[0].body.requestBody.blockElements.map((e) => e.blockKey), ['sellerRefundOverallSumData', 'sellerRefundOverallSumDataTrend']);
    assert.equal(withTrend[0].body.type, 'sellerRefundOverallSumData');
    // a section that is only a trend is read when it is chosen
    const alone = planRequests(viewOf('trade-data', 'deal'), { date: 'recent_7', sections: ['trend'] }, NOW);
    assert.equal(alone.length, 1);
    assert.equal(alone[0].elements[0].element.blockKey, 'sellerCarrierChannelTrend');
});

test('the default sections: no trend section without --trend, the account sections only with --account', () => {
    const deal = viewOf('trade-data', 'deal');
    assert.deepEqual(selectSections(deal, {}).map((s) => s.name), ['overall', 'carriers', 'accounts', 'crowd']);
    assert.deepEqual(selectSections(deal, { trend: true }).map((s) => s.name), ['overall', 'trend', 'carriers', 'accounts', 'crowd']);
    const account = viewOf('trade-data', 'account');
    assert.deepEqual(selectSections(account, {}).map((s) => s.name), ['accounts', 'overall']);
    assert.deepEqual(selectSections(account, { account: true }).map((s) => s.name), ['accounts', 'overall', 'carriers', 'notes', 'items']);
    assert.throws(() => selectSections(account, { sections: ['carriers'] }), /needs --account/);
    assert.throws(() => selectSections(deal, { sections: ['nope'] }), /no such section nope/);
});

test('--date: the page\'s rolling periods and a custom range; anything else is a usage error, and a calendar view takes --week / --month instead', () => {
    const deal = viewOf('trade-data', 'deal');
    const first = (opts) => planRequests(deal, { sections: ['overall'], ...opts }, NOW)[0].body.requestBody.blockElements[0].filterMap;
    assert.deepEqual(first({ date: 'recent_30' }), { dateSelectType: 'recent_30', dateType: 3, sellerManageType: 'all' });
    assert.deepEqual(first({ date: '2026-09-01..2026-09-07' }), { dateType: 0, dateSelectType: 'custom', startDate: '2026-09-01', endDate: '2026-09-07', sellerManageType: 'all' });
    assert.deepEqual(first({}), { dateSelectType: 'recent_7', dateType: 2, sellerManageType: 'all' });
    for (const bad of ['recent_14', 'recent_90', 'yesterday', '2026-09-08..2026-09-01', '2026-02-30..2026-03-02', '2025-01-01..2026-09-01']) {
        assert.throws(() => first({ date: bad }), /--date/, bad);
    }
    assert.throws(() => first({ week: '2026-09-28' }), /--week and --month are for the customer-service view/);
    const customer = viewOf('service-data', 'customer');
    const c = (opts) => planRequests(customer, { sections: ['overall'], ...opts }, NOW)[0].body.requestBody.blockElements[0].filterMap;
    assert.deepEqual(c({ week: '2026-09-30' }), { dateSelectType: 'week', dateType: 4, date: '2026-09-28' });     // any day of the week → its Monday, as the page sends it
    assert.deepEqual(c({}), { dateSelectType: 'week', dateType: 4, date: '2026-09-28' });                          // the current week by default
    assert.deepEqual(c({ month: '2026-08' }), { dateType: 5, date: '2026-08-01' });
    assert.throws(() => c({ date: 'recent_7' }), /calendar week or month/);
    assert.throws(() => c({ week: '2026-09-28', month: '2026-08' }), /--week or --month, not both/);
    assert.throws(() => c({ month: '2026-13' }), /--month must be YYYY-MM/);
    assert.throws(() => c({ week: '2026-02-30' }), /--week must be a day/);
});

test('the user\'s picks are the page\'s own values: a value the page has no option for is refused before anything is sent', () => {
    const refundPay = viewOf('trade-data', 'refund-pay');
    const el = (params) => planRequests(refundPay, { sections: ['accounts'], params }, NOW)[0].body.requestBody.blockElements[0].filterMap;
    assert.deepEqual(el({ 'manage-type': '自营', carrier: '直播', 'refund-type': '退货退款' }), { dateSelectType: 'recent_7', dateType: 2, sellerManageType: '自营', newCarrierNameGroup: '直播', refundAfterSaleType: '退货退款' });
    assert.throws(() => el({ carrier: 'live' }), /--carrier must be one of 全部 \| 笔记 \| 直播 \| 商卡/);
    assert.throws(() => el({ 'refund-type': 'all' }), /--refund-type must be one of/);
    assert.throws(() => el({ account: 'x' }), /--account is not an option of this view/);
    // a filter reaches only the blocks whose request carries that key: the overall pair has no refundAfterSaleType
    const overall = planRequests(refundPay, { sections: ['overall'], params: { 'refund-type': '退货退款', carrier: '笔记' } }, NOW)[0].body.requestBody.blockElements[0].filterMap;
    assert.equal(overall.refundAfterSaleType, undefined);
    assert.equal(overall.newCarrierNameGroup, '笔记');
    // a free-text pick: the account id and the search word must not be empty
    const account = viewOf('trade-data', 'account');
    assert.throws(() => planRequests(account, { params: { account: '  ' } }, NOW), /needs a non-empty value/);
    assert.throws(() => planRequests(viewOf('search-data', 'words'), { params: { word: '' } }, NOW), /needs a non-empty value/);
    assert.equal(planRequests(viewOf('search-data', 'words'), { params: { word: '帽子' } }, NOW)[0].body.requestBody.blockElements[0].filterMap.searchWord, '帽子');
});

test('paging and sort apply to one list, in the page\'s own shape; a list the page asks for whole takes neither', () => {
    const cps = viewOf('trade-data', 'cps');
    const one = (opts) => planRequests(cps, { sections: ['distributors'], ...opts }, NOW)[0].body.requestBody.blockElements[0];
    assert.deepEqual(one({}), { blockKey: 'sellerDistributorList', filterMap: { dateSelectType: 'recent_7', dateType: 2 }, orderBy: [{ field: 'payGmv', orderBy: 'desc' }], page: 1, size: 10 });
    assert.deepEqual(one({ page: 3, pageSize: 200, orderBy: { field: 'payUserNum', dir: 'asc' } }), { blockKey: 'sellerDistributorList', filterMap: { dateSelectType: 'recent_7', dateType: 2 }, orderBy: [{ field: 'payUserNum', orderBy: 'asc' }], page: 3, size: 200 });
    assert.throws(() => one({ pageSize: 201 }), /--page-size must be at most 200/);
    // the comment page sorts its labels with `sort`, not `orderBy`, and does not page them
    const labels = planRequests(viewOf('service-data', 'comment'), { sections: ['labels'], orderBy: { field: 'labelCnt', dir: 'asc' } }, NOW)[0].body.requestBody.blockElements[0];
    assert.deepEqual(labels.orderBy, [{ field: 'labelCnt', sort: 'asc' }]);
    assert.equal(labels.page, undefined);
    assert.throws(() => planRequests(viewOf('service-data', 'comment'), { sections: ['labels'], page: 2 }, NOW), /asked for whole by the page/);
    assert.throws(() => planRequests(viewOf('service-data', 'comment'), { sections: ['labels'], all: true }, NOW), /asked for whole by the page/);
    // a list the page does not sort has no --order-by
    assert.throws(() => planRequests(viewOf('trade-data', 'orders'), { orderBy: { field: 'x', dir: 'asc' } }, NOW), /has no sort/);
    // paging options need exactly one list
    // the run's one list takes them, the summaries beside it are read as usual (deal has one list: accounts)
    const deal = planRequests(viewOf('trade-data', 'deal'), { page: 2 }, NOW);
    assert.equal(deal.find((r) => r.section.name === 'accounts').body.requestBody.blockElements[0].page, 2);
    assert.equal(deal.find((r) => r.section.name === 'overall').body.requestBody.blockElements[0].page, undefined);
    assert.throws(() => planRequests(viewOf('trade-data', 'deal'), { sections: ['overall'], page: 2 }, NOW), /apply to one list/);
    assert.throws(() => planRequests(viewOf('trade-data', 'refund'), { page: 2 }, NOW), /apply to one list: pick it with --sections \(this run has 3: accounts, categories, reasons\)/);
    // two sort keys stay two (the refund reasons page sorts by amount, then by people)
    const reasons = planRequests(viewOf('trade-data', 'refund'), { sections: ['reasons'] }, NOW)[0].body.requestBody.blockElements[0];
    assert.deepEqual(reasons.orderBy, [{ field: 'refundPayGmv', orderBy: 'desc' }, { field: 'onlyRefundUserNum', orderBy: 'desc' }]);
});

test('the customer-service trio is one request in the page\'s own form (url inside the body, type beside it); without --trend it is the overall block alone', () => {
    const customer = viewOf('service-data', 'customer');
    const trio = planRequests(customer, { week: '2026-09-28', sections: ['overall'], trend: true }, NOW)[0];
    assert.deepEqual(trio.body.requestBody.url, '/api/edith/butterfly/data');
    assert.deepEqual(trio.body.requestBody.blockElements.map((e) => e.blockKey), ['sellerCSOverall', 'sellerCSTrend', 'sellerCSExcellentTrend']);
    assert.equal(trio.body.type, 'sellerCSOverall');
    const alone = planRequests(customer, { week: '2026-09-28', sections: ['overall'] }, NOW)[0];
    assert.equal(alone.body.requestBody.url, undefined);
    assert.equal(alone.body.type, undefined);
});

test('views are complete specs: every block has a type, every list says how it is paged and whether its rows may be shown', () => {
    const seen = new Set();
    for (const [command, spec] of Object.entries(COMMANDS)) {
        assert.ok(Object.hasOwn(spec.views, spec.default), `${command}: default view exists`);
        for (const [name, view] of Object.entries(spec.views)) {
            assert.ok(view.page.startsWith('/app-datacenter/'), `${command}/${name}: page`);
            assert.ok(view.dates === 'rolling' ? /^recent_(1|7|30)$|^now$/.test(view.date) : ['calendar', 'now', 'none'].includes(view.dates), `${command}/${name}: dates`);
            if (view.date === 'now') assert.ok(view.dateModes?.includes('now'), `${command}/${name}: a view that starts at now says so in dateModes`);
            assert.ok(view.gaps.length > 0, `${command}/${name} states what it does not cover`);
            const names = view.sections.map((s) => s.name);
            assert.equal(new Set(names).size, names.length, `${command}/${name}: section names are unique`);
            for (const s of view.sections) {
                for (const e of s.elements) {
                    assert.ok(['single_data', 'time_line', 'flat_table', 'tree_table'].includes(e.type), `${e.block}: type`);
                    seen.add(e.block);
                }
                if (s.kind === 'table') {
                    assert.equal(s.elements.length, 1);
                    assert.ok(s.table.paged === (s.table.size !== null), `${s.name}: paged and size agree`);
                    assert.ok(['shown', 'withheld', undefined].includes(s.elements[0].rowsPolicy));
                }
                if (s.kind === 'endpoint') {
                    assert.ok(ENDPOINTS[s.endpoint], `${s.name}: a known endpoint`);
                    assert.equal(s.elements.length, 0);
                    if (s.table) assert.ok(s.table.paged === (s.table.size !== null) && s.table.max >= s.table.size, `${s.name}: paged and size agree`);
                }
                if (s.split) assert.ok(s.elements.every((e) => Object.hasOwn(e.filter, s.split)), `${s.name}: every element carries the split key`);
                for (const select of selectsOf(view).filter((x) => x.param === s.needs && x.section !== s.name)) {
                    assert.ok(names.indexOf(select.section) < names.indexOf(s.name), `${s.name}: read after the list its pick is checked against`);
                }
            }
            for (const select of selectsOf(view)) assert.ok(names.includes(select.section) && view.params[select.param], `${command}/${name}: the pick and its list exist`);
        }
    }
    assert.ok(seen.size >= 80, `${seen.size} distinct blocks`);
});

test('dates: real-time and dateless pages take no --date; the live sessions page takes now besides the rolling windows; no other view takes now', () => {
    assert.throws(() => planRequests(viewOf('goods-data', 'realtime'), { date: 'recent_7' }, NOW), /real time .* takes no --date/);
    assert.throws(() => planRequests(viewOf('market-data', 'live-rank'), { date: 'recent_7' }, NOW), /no date of its own/);
    assert.throws(() => planRequests(viewOf('goods-data', 'realtime'), { week: '2026-09-28' }, NOW), /--week and --month are for the customer-service view/);
    const sessions = viewOf('live-data', 'sessions');
    const f = (date) => planRequests(sessions, { date, sections: ['overall'] }, NOW)[0].body.requestBody.blockElements[0].filterMap;
    assert.deepEqual(f(undefined), { dateSelectType: 'now', dateType: -1, anchorType: 0, anchorId: 'all' });
    assert.deepEqual(f('recent_7'), { dateSelectType: 'recent_7', dateType: 2, anchorType: 0, anchorId: 'all' });
    assert.deepEqual(f('2026-09-01..2026-09-07'), { dateType: 0, dateSelectType: 'custom', startDate: '2026-09-01', endDate: '2026-09-07', anchorType: 0, anchorId: 'all' });
    assert.throws(() => planRequests(viewOf('trade-data', 'deal'), { date: 'now' }, NOW), /--date/);
    assert.throws(() => planRequests(viewOf('live-data', 'overview'), { date: 'now' }, NOW), /--date/);
    // a fixed-date block keeps the page's own date whatever the run's
    const living = planRequests(sessions, { date: 'recent_7', sections: ['living', 'main-account'] }, NOW).map((r) => r.body.requestBody.blockElements[0].filterMap);
    assert.deepEqual(living, [{ dateType: -1 }, { dateType: 1 }]);
    const fair = planRequests(viewOf('fair-data', 'overview'), { date: 'recent_30', sections: ['admission', 'refund'] }, NOW).map((r) => r.body.requestBody.blockElements[0].filterMap);
    assert.deepEqual(fair, [{ dateType: 1 }, { dateType: 3 }]);
});

test('the 市集 carriers are four requests, one block each, in the page\'s single-block form; --manage-type reaches the conversion sections only, as on the page', () => {
    const fair = viewOf('fair-data', 'overview');
    const carriers = planRequests(fair, { sections: ['carriers'] }, NOW);
    assert.deepEqual(carriers.map((r) => r.part), ['全部', '笔记', '直播', '商卡']);
    for (const r of carriers) {
        assert.equal(r.body.requestBody.blockElements.length, 1);
        assert.equal(r.body.type, 'seller2TabDataOverall');
        assert.equal(r.body.requestBody.blockElements[0].filterMap.newCarrierNameGroup, r.part);
    }
    const picked = planRequests(fair, { trend: true, params: { 'manage-type': '带货' } }, NOW);
    const by = (name) => picked.filter((r) => r.section.name === name).map((r) => r.body.requestBody.blockElements.map((e) => e.filterMap.accountManageType));
    assert.deepEqual(by('overall'), [['全部', '全部']], 'the 市集数据 cards stay 全部');
    assert.deepEqual(by('carriers'), [['带货'], ['带货'], ['带货'], ['带货']]);
    assert.deepEqual(by('items'), [['带货']]);
    assert.throws(() => planRequests(fair, { params: { 'manage-type': 'all' } }, NOW), /--manage-type must be one of 全部 \| 自营 \| 带货/);
});

test('--anchor: the anchor sections are read only with it, after the anchor list; the anchor\'s type comes from its row (bindSelected), as the page does', () => {
    const anchors = viewOf('live-data', 'anchors');
    assert.deepEqual(selectSections(anchors, {}).map((s) => s.name), ['list', 'overall', 'items']);
    assert.deepEqual(selectSections(anchors, { picks: ['anchor'] }).map((s) => s.name), ['list', 'overall', 'items', 'anchor-overall', 'anchor-rooms', 'anchor-items']);
    assert.throws(() => planRequests(anchors, { sections: ['anchor-rooms'] }, NOW), /needs --anchor/);
    assert.throws(() => planRequests(anchors, { sections: ['anchor-rooms'], params: { anchor: 'X' } }, NOW), /checked against the 主播列表/);
    const plan = planRequests(anchors, { params: { anchor: 'A1' } }, NOW);
    const rooms = plan.find((r) => r.section.name === 'anchor-rooms');
    assert.deepEqual(rooms.body.requestBody.blockElements[0].filterMap, { dateSelectType: 'recent_7', dateType: 2, anchorId: 'A1' }, 'before the list is read: no type yet');
    assert.equal(rooms.body.type, 'liveDataAnchorRoomList', 'the room list is asked with type in the body, as the page does');
    bindSelected(plan, anchors.select, { anchorId: 'A1', anchorType: 1 });
    for (const r of plan) {
        const f = r.body.requestBody.blockElements[0].filterMap;
        if (r.section.needs === 'anchor') assert.deepEqual([f.anchorId, f.anchorType], ['A1', 1], r.section.name);
        else assert.equal(f.anchorType, undefined, `${r.section.name}: the all-anchor sections are not bound`);
    }
});

test('the paging of the note lists is repeated inside the filter, as the pages send it; the 实时商品 list sorts only by its own columns and pages up to 100', () => {
    const notes = planRequests(viewOf('note-data', 'cooperate'), { sections: ['notes'], page: 3, pageSize: 20, orderBy: { field: 'payPkgCnt', dir: 'asc' } }, NOW)[0].body.requestBody.blockElements[0];
    assert.deepEqual([notes.page, notes.size, notes.filterMap.pageNo, notes.filterMap.pageSize, notes.filterMap.orderField, notes.filterMap.sortType], [3, 20, 3, 20, 'payPkgCnt', 'asc']);
    assert.deepEqual(notes.orderBy, [{ field: 'payPkgCnt', orderBy: 'asc' }]);
    const realtime = viewOf('goods-data', 'realtime');
    const q = (opts) => planRequests(realtime, opts, NOW)[0].query;
    assert.deepEqual(q({}), { displayViewType: 2, orderField: 'payGmv', sortType: 'desc', pageNo: 1, pageSize: 10, total: 0, filterValue: '' });
    assert.deepEqual(q({ page: 2, pageSize: 100, orderBy: { field: 'goodsUv', dir: 'asc' } }), { displayViewType: 2, orderField: 'goodsUv', sortType: 'asc', pageNo: 2, pageSize: 100, total: 0, filterValue: '' });
    assert.throws(() => q({ pageSize: 101 }), /at most 100/);
    assert.throws(() => q({ orderBy: { field: 'name', dir: 'asc' } }), /--order-by for the items list is one of payGmv/);
    const rank = viewOf('market-data', 'live-rank');
    const body = (params) => planRequests(rank, { sections: ['rank'], params }, NOW)[0].body;
    assert.deepEqual(body({ tops: 'gmv', window: '90', 'seller-type': '品牌店' }), { searchName: '', topsType: 'gmv', timeWindow: 90, sellerType: '品牌店', isSimilar: false, page: 1, size: 10 });
    assert.throws(() => body({ window: '7' }), /--window must be one of 30 \| 90/);
});

test('the 总览 service radar is the page\'s aggregate request: four asked blocks, the answered block named in requestBody.conditions, no type in the body', () => {
    const plan = planRequests(viewOf('shop-data', 'overview'), { trend: true }, NOW);
    const radar = plan.find((r) => r.section.name === 'radar');
    assert.deepEqual(radar.query, { type: 'expressRankDataV2' });
    assert.deepEqual(radar.body.requestBody.conditions, { aggregateType: 'single_data:flat_table', blockKey: 'service_radar', blockName: '服务雷达' });
    assert.deepEqual(radar.body.requestBody.blockElements.map((e) => e.blockKey), ['expressRankDataV2', 'afterSaleRankDataV2', 'goodsReviewRankDataV2', 'csRankDataV2']);
    assert.equal(radar.body.type, undefined);
    assert.deepEqual(plan.map((r) => r.section.name), ['overall', 'radar', 'service', 'service-trend']);
    assert.deepEqual(planRequests(viewOf('shop-data', 'overview'), {}, NOW).map((r) => r.section.name), ['overall', 'radar', 'service'], 'the service trend only with --trend');
    // the 商品排行 repeats its page in the filter, not its sort (unlike the note lists)
    const items = planRequests(viewOf('item-data', 'overview'), { sections: ['items'], page: 2, pageSize: 20, orderBy: { field: 'uv', dir: 'asc' }, params: { carrier: '商卡', 'manage-type': '自营', item: 'ABC' } }, NOW)[0].body.requestBody.blockElements[0];
    assert.deepEqual(JSON.parse(JSON.stringify(items.filterMap)), { dateSelectType: 'recent_7', dateType: 2, displayViewType: 2, idOrName: 'ABC', sellerManageType: '自营', newCarrierNameGroup: '商卡', pageNo: 2, pageSize: 20 }, 'no category: its keys drop out of the request, as the page sends it');
    assert.deepEqual([items.page, items.size, items.orderBy], [2, 20, [{ field: 'uv', orderBy: 'asc' }]]);
    assert.throws(() => planRequests(viewOf('item-data', 'overview'), { sections: ['items'], pageSize: 51 }, NOW), /at most 50/);
    assert.throws(() => planRequests(viewOf('item-data', 'overview'), { params: { carrier: '商品卡' } }, NOW), /--carrier must be one of all \| 直播 \| 笔记 \| 商卡/);
    // real time: the hourly chart's form and card are the page's
    const rt = planRequests(viewOf('shop-data', 'realtime'), { params: { chart: 'hourly', metric: 'deal_order_cnt' } }, NOW);
    assert.deepEqual(rt.map((r) => [r.path, r.query ?? null]), [['edith:/business_data/realtime_overview_v2', null], ['edith:/business_data/realtime_trend_v2', { chartType: 1, label: 'deal_order_cnt' }]]);
    assert.throws(() => planRequests(viewOf('shop-data', 'realtime'), { params: { metric: 'payGmv' } }, NOW), /--metric must be one of seller_real_income_amt/);
});
